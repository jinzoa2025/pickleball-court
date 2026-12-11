/**
 * PickleHub HTTP API. Runs as a Cloudflare Pages Function (functions/api/[[path]].ts) with D1 bound as DB,
 * and the same code runs inside the browser for the on-device demo (sql.js).
 *
 *   POST /api/setup            { setup_key, name, slug, timezone, owner_label }  -> owner access code (needs SETUP_KEY)
 *   POST /api/auth/redeem      { code }                     -> { token, role, club }
 *   POST /api/auth/signout
 *   GET  /api/sync                                           -> { seq } (cheap poll for changes)
 *   GET  /api/state?session=                                 -> club, roster, live session
 *   GET  /api/results?from=&to=&player=                      -> finished matches and rating history
 *   GET  /api/codes   GET /api/audit                         -> admin lists
 *   POST /api/op/:name  { ...args }                          -> one change (see OPS)
 *   GET  /api/public/:slug                                   -> public board (club must turn it on)
 */
import { PHError } from '../domain/types'
import type { DB } from './db'
import { OPS, createClub, type Ctx, type OpName } from './ops'
import { accessCodes, auditLog, clubState, publicBoard, results } from './reads'
import { err, newId, newToken, normalizeCode, row, safeEqual, sha256, st } from './util'

export interface Env { DB: DB; SETUP_KEY?: string }
const TOKEN_DAYS = 60
const STATUS: Record<PHError['code'], number> = {
  PH_AUTH: 401, PH_FORBIDDEN: 403, PH_NOT_FOUND: 404, PH_INVALID: 400, PH_CONFLICT: 409, PH_STALE: 409, PH_DUPLICATE_NAME: 409,
  PH_UNAVAILABLE: 422, PH_REQUEST_REUSED: 409, PH_NETWORK: 503,
}
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ ok: true, data }), { status, headers: HEADERS })
const fail = (e: PHError) => new Response(JSON.stringify({ ok: false, error: { code: e.code, message: e.message } }), { status: STATUS[e.code] ?? 400, headers: HEADERS })

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > 64_000) throw err('PH_INVALID', 'Request is too large.')
  if (!text) return {}
  try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) return v; throw 0 } catch { throw err('PH_INVALID', 'Send a JSON object.') }
}

async function authenticate(req: Request, env: Env, now: number): Promise<Ctx> {
  const h = req.headers.get('Authorization') ?? ''
  if (!h.startsWith('Bearer ') || h.length > 200) throw err('PH_AUTH', 'Sign in with your club access code.')
  const s = await row<{ club_id: string; code_id: string; role: Ctx['role']; label: string; expires_at: number; revoked_at: number | null }>(env.DB,
    `SELECT a.club_id, a.code_id, c.role, c.label, a.expires_at, c.revoked_at FROM auth_sessions a JOIN access_codes c ON c.id = a.code_id WHERE a.token_hash = ?`, await sha256(h.slice(7)))
  if (!s || s.revoked_at || s.expires_at < now) throw err('PH_AUTH', 'Your sign-in has ended. Enter your access code again.')
  return { db: env.DB, clubId: s.club_id, role: s.role, actor: s.code_id, actorLabel: s.label, now: () => Date.now() }
}

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname.replace(/\/+$/, '')
  const now = Date.now()
  try {
    if (!env.DB) throw err('PH_NETWORK', 'The club database is not connected yet.')
    if (req.method === 'GET' && path === '/api/health') return ok({ status: 'ok', time: now })

    if (req.method === 'POST' && path === '/api/setup') {
      const a = await body(req)
      if (!env.SETUP_KEY || env.SETUP_KEY.length < 24) throw err('PH_FORBIDDEN', 'Club setup is turned off on this server.')
      if (typeof a.setup_key !== 'string' || !safeEqual(await sha256(a.setup_key), await sha256(env.SETUP_KEY))) throw err('PH_FORBIDDEN', 'That setup key is wrong.')
      return ok(await createClub(env.DB, now, { name: a.name, slug: a.slug, timezone: a.timezone, owner_label: a.owner_label }), 201)
    }

    if (req.method === 'POST' && path === '/api/auth/redeem') {
      const a = await body(req)
      const code = typeof a.code === 'string' ? normalizeCode(a.code) : ''
      if (code.length < 12 || code.length > 40) throw err('PH_AUTH', 'That access code is not right.')
      const c = await row<{ id: string; club_id: string; role: string; label: string; revoked_at: number | null }>(env.DB, 'SELECT id, club_id, role, label, revoked_at FROM access_codes WHERE code_hash = ?', await sha256(code))
      if (!c || c.revoked_at) throw err('PH_AUTH', 'That access code is not right, or it was turned off.')
      const token = newToken()
      await env.DB.batch([
        st(env.DB, 'INSERT INTO auth_sessions (token_hash, club_id, code_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', await sha256(token), c.club_id, c.id, now, now + TOKEN_DAYS * 864e5),
        st(env.DB, 'UPDATE access_codes SET last_used_at = ? WHERE id = ?', now, c.id),
        st(env.DB, 'DELETE FROM auth_sessions WHERE expires_at < ?', now),
      ])
      const club = await row(env.DB, 'SELECT id, name, slug FROM clubs WHERE id = ?', c.club_id)
      return ok({ token, role: c.role, label: c.label, club, expires_at: now + TOKEN_DAYS * 864e5 })
    }

    const pub = /^\/api\/public\/([a-z0-9-]{3,48})$/.exec(path)
    if (req.method === 'GET' && pub) {
      const board = await publicBoard(env.DB, pub[1], now)
      if (!board) throw err('PH_NOT_FOUND', 'This club has no public board.')
      return ok(board)
    }

    const ctx = await authenticate(req, env, now)
    if (req.method === 'POST' && path === '/api/auth/signout') {
      await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await sha256((req.headers.get('Authorization') ?? '').slice(7))).run()
      return ok({})
    }
    if (req.method === 'GET' && path === '/api/sync') {
      const c = await row<{ write_seq: number }>(env.DB, 'SELECT write_seq FROM clubs WHERE id = ?', ctx.clubId)
      return ok({ seq: c?.write_seq ?? 0 })
    }
    if (req.method === 'GET' && path === '/api/state') return ok(await clubState(ctx, url.searchParams.get('session')))
    if (req.method === 'GET' && path === '/api/results') {
      const n = (k: string) => (url.searchParams.get(k) ? Number(url.searchParams.get(k)) : undefined)
      return ok(await results(ctx, { from: n('from'), to: n('to'), player: url.searchParams.get('player') }))
    }
    if (req.method === 'GET' && path === '/api/codes') return ok(await accessCodes(ctx))
    if (req.method === 'GET' && path === '/api/audit') return ok(await auditLog(ctx))
    const op = /^\/api\/op\/([A-Za-z]+)$/.exec(path)
    if (req.method === 'POST' && op && Object.hasOwn(OPS, op[1])) {
      const a = await body(req)
      return ok(await OPS[op[1] as OpName](ctx, a))
    }
    throw err('PH_NOT_FOUND', 'Unknown API route.')
  } catch (e) {
    if (e instanceof PHError) return fail(e)
    console.error('picklehub api error', e)
    return fail(new PHError('PH_NETWORK', 'Something went wrong on the server. Try again.'))
  }
}

export { newId }
