/**
 * PickleHub HTTP API. Runs as a Cloudflare Pages Function (functions/api/[[path]].ts) with D1 bound as DB,
 * and the same code runs inside the browser for the on-device demo (sql.js).
 *
 *   POST /api/setup            { name, slug, timezone, owner_label }  -> owner access code (open to anyone, with limits)
 *   POST /api/auth/redeem      { code }                     -> { token, role, club }
 *   POST /api/auth/signout
 *   GET  /api/sync                                           -> { seq } (cheap poll for changes)
 *   GET  /api/state?session=                                 -> club, roster, live session
 *   GET  /api/results?from=&to=&player=                      -> finished matches and rating history
 *   GET  /api/codes   GET /api/audit                         -> admin lists
 *   POST /api/op/:name  { ...args }                          -> one change (see OPS)
 *   GET  /api/public/:slug                                   -> public board (club must turn it on)
 *   GET  /api/tournaments   GET /api/tournaments/:id         -> the club's tournaments
 *   GET  /api/e/:key, POST /api/e/:key/join|cancel             -> a scheduled game's sign-up page (see events.ts)
 *   GET  /api/t/:key?since=                                  -> live tournament view, no sign-in (secret link)
 *   GET  /api/kudos?player=   POST /api/kudos                -> a player's kudos; give or take back one (see kudos.ts)
 */
import { PHError } from '../domain/types'
import type { DB } from './db'
import { OPS, createClub, type Ctx, type OpName } from './ops'
import { accessCodes, auditLog, clubState, publicBoard, results } from './reads'
import { handleMember } from './members'
import { handleSite } from './site'
import { chatDelete, chatList, chatMark, chatPost } from './chat'
import { TOURNAMENT_OPS, publicTournament, tournamentGet, tournamentList } from './tournaments'
import { EVENT_OPS } from './events'
import { RECOUNT_OPS } from './recount'
import { LINK_OPS, accountMatches } from './links'
import { kudosGet, kudosGive } from './kudos'
import { AUTO_DRAW_AFTER, autoFill } from './autodraw'
import { RESERVED_SLUGS, err, newId, newToken, normalizeCode, row, safeEqual, sha256, st } from './util'

export interface Env { DB: DB; SETUP_KEY?: string }
const TOKEN_DAYS = 60
/** Club sign-up limits. A request that sends the server's SETUP_KEY (if one is set) skips them. */
export const SIGNUP_LIMITS = { perAddressPerDay: 3, allPerHour: 30 }
const DAY = 864e5
const STATUS: Record<PHError['code'], number> = {
  PH_AUTH: 401, PH_FORBIDDEN: 403, PH_NOT_FOUND: 404, PH_INVALID: 400, PH_CONFLICT: 409, PH_STALE: 409, PH_DUPLICATE_NAME: 409,
  PH_UNAVAILABLE: 422, PH_REQUEST_REUSED: 409, PH_NETWORK: 503, PH_LIMIT: 429, PH_FULL: 409, PH_WAITING: 422,
}
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ ok: true, data }), { status, headers: HEADERS })
const fail = (e: PHError) => new Response(JSON.stringify({ ok: false, error: { code: e.code, message: e.message } }), { status: STATUS[e.code] ?? 400, headers: HEADERS })

async function body(req: Request, limit = 64_000): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > limit) throw err('PH_INVALID', 'Request is too large.')
  if (!text) return {}
  try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) return v; throw 0 } catch { throw err('PH_INVALID', 'Send a JSON object.') }
}

async function authenticate(req: Request, env: Env, now: number): Promise<Ctx> {
  const h = req.headers.get('Authorization') ?? ''
  if (!h.startsWith('Bearer ') || h.length > 200) throw err('PH_AUTH', 'Sign in with your club access code.')
  const s = await row<{ club_id: string; code_id: string; role: Ctx['role']; label: string; expires_at: number; revoked_at: number | null; player_id: string | null }>(env.DB,
    `SELECT a.club_id, a.code_id, c.role, c.label, a.expires_at, c.revoked_at, cm.player_id FROM auth_sessions a JOIN access_codes c ON c.id = a.code_id
       LEFT JOIN club_members cm ON cm.access_code_id = c.id AND cm.status = 'approved' WHERE a.token_hash = ?`, await sha256(h.slice(7)))
  if (!s || s.revoked_at || s.expires_at < now) throw err('PH_AUTH', 'Your sign-in has ended. Enter your access code again.')
  return { db: env.DB, clubId: s.club_id, role: s.role, actor: s.code_id, actorLabel: s.label, now: () => Date.now(), playerId: s.player_id }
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
      // A hidden form field that people never fill in. Simple bots fill every field.
      if (typeof a.website === 'string' && a.website.trim()) throw err('PH_INVALID', 'Could not create the club.')
      const slug = typeof a.slug === 'string' ? a.slug.trim().toLowerCase() : ''
      if (RESERVED_SLUGS.has(slug)) throw err('PH_CONFLICT', 'That club link is taken. Pick another.')
      const trusted = !!env.SETUP_KEY && env.SETUP_KEY.length >= 24 && typeof a.setup_key === 'string' && safeEqual(await sha256(a.setup_key), await sha256(env.SETUP_KEY))
      const ipHash = await sha256('picklehub-signup:' + (req.headers.get('CF-Connecting-IP') ?? 'unknown'))
      if (!trusted) {
        const mine = await row<{ n: number }>(env.DB, 'SELECT count(*) AS n FROM club_signups WHERE ip_hash = ? AND created_at > ?', ipHash, now - DAY)
        if ((mine?.n ?? 0) >= SIGNUP_LIMITS.perAddressPerDay) throw err('PH_LIMIT', 'You have made the most clubs allowed for today. Try again tomorrow.')
        const all = await row<{ n: number }>(env.DB, 'SELECT count(*) AS n FROM club_signups WHERE created_at > ?', now - 3_600_000)
        if ((all?.n ?? 0) >= SIGNUP_LIMITS.allPerHour) throw err('PH_LIMIT', 'Lots of clubs were made in the last hour. Try again in a little while.')
      }
      const made = await createClub(env.DB, now, { name: a.name, slug, timezone: a.timezone, owner_label: a.owner_label })
      await env.DB.batch([
        st(env.DB, 'INSERT INTO club_signups (ip_hash, club_id, created_at) VALUES (?, ?, ?)', ipHash, made.club_id, now),
        st(env.DB, 'DELETE FROM club_signups WHERE created_at < ?', now - 7 * DAY),
      ])
      return ok(made, 201)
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
      const since = url.searchParams.get('since')
      const board = await publicBoard(env.DB, pub[1], now, since && /^\d{1,12}$/.test(since) ? Number(since) : undefined)
      if (!board) throw err('PH_NOT_FOUND', 'This club has no public board.')
      return ok(board)
    }

    const tl = /^\/api\/t\/([a-z0-9]{12})$/.exec(path)
    if (req.method === 'GET' && tl) {
      const since = url.searchParams.get('since')
      const t = await publicTournament(env.DB, tl[1], since && /^\d{1,15}$/.test(since) ? Number(since) : undefined)
      if (!t) throw err('PH_NOT_FOUND', 'This tournament link does not work. Ask the organizer for a new one.')
      return ok(t)
    }

    if (path === '/api/site' || path.startsWith('/api/site/')) {
      const out = await handleSite(req, env.DB, path, now, (limit?: number) => body(req, limit))
      return ok(out.data, out.status)
    }

    if (path.startsWith('/api/me') || path.startsWith('/api/e/') || path.startsWith('/api/clubs') || path === '/api/games' || path.startsWith('/api/checkin/') || path.startsWith('/api/photos/')) {
      const out = await handleMember(req, env, path, url, now, (limit?: number) => body(req, limit))
      if (out instanceof Response) return out
      if (out) return ok(out.data, out.status)
      throw err('PH_NOT_FOUND', 'Unknown API route.')
    }

    const ctx = await authenticate(req, env, now)
    if (req.method === 'POST' && path === '/api/auth/signout') {
      await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await sha256((req.headers.get('Authorization') ?? '').slice(7))).run()
      return ok({})
    }
    if (req.method === 'GET' && path === '/api/sync') {
      const c = await row<{ write_seq: number }>(env.DB, 'SELECT write_seq FROM clubs WHERE id = ?', ctx.clubId)
      return ok({ seq: c?.write_seq ?? 0, chat: await chatMark(ctx).catch(() => 0) })
    }
    if (req.method === 'GET' && path === '/api/state') return ok(await clubState(ctx, url.searchParams.get('session')))
    if (req.method === 'GET' && path === '/api/results') {
      const n = (k: string) => (url.searchParams.get(k) ? Number(url.searchParams.get(k)) : undefined)
      return ok(await results(ctx, { from: n('from'), to: n('to'), player: url.searchParams.get('player') }))
    }
    if (req.method === 'GET' && path === '/api/codes') return ok(await accessCodes(ctx))
    if (req.method === 'GET' && path === '/api/audit') return ok(await auditLog(ctx))
    if (req.method === 'GET' && path === '/api/accounts') return ok(await accountMatches(ctx, url.searchParams.get('player') ?? '', url.searchParams.get('u')))
    if (req.method === 'GET' && path === '/api/kudos') return ok(await kudosGet(ctx, url.searchParams.get('player')))
    if (req.method === 'POST' && path === '/api/kudos') return ok(await kudosGive(ctx, await body(req)))
    if (req.method === 'GET' && path === '/api/chat') return ok(await chatList(ctx, Number(url.searchParams.get('before')) || undefined, Number(url.searchParams.get('after')) || undefined))
    if (req.method === 'POST' && path === '/api/chat') return ok(await chatPost(ctx, await body(req)))
    if (req.method === 'POST' && path === '/api/chat/delete') return ok(await chatDelete(ctx, await body(req)))
    if (req.method === 'GET' && path === '/api/tournaments') return ok(await tournamentList(ctx))
    const tg = /^\/api\/tournaments\/([a-f0-9]{32})$/.exec(path)
    if (req.method === 'GET' && tg) return ok(await tournamentGet(ctx, tg[1]))
    const op = /^\/api\/op\/([A-Za-z]+)$/.exec(path)
    if (req.method === 'POST' && op && (Object.hasOwn(OPS, op[1]) || Object.hasOwn(TOURNAMENT_OPS, op[1]) || Object.hasOwn(EVENT_OPS, op[1]) || Object.hasOwn(RECOUNT_OPS, op[1]) || Object.hasOwn(LINK_OPS, op[1]))) {
      const a = await body(req)
      const data = Object.hasOwn(OPS, op[1]) ? await OPS[op[1] as OpName](ctx, a)
        : Object.hasOwn(EVENT_OPS, op[1]) ? await EVENT_OPS[op[1] as keyof typeof EVENT_OPS](ctx, a)
        : Object.hasOwn(RECOUNT_OPS, op[1]) ? await RECOUNT_OPS[op[1] as keyof typeof RECOUNT_OPS](ctx, a)
        : Object.hasOwn(LINK_OPS, op[1]) ? await LINK_OPS[op[1] as keyof typeof LINK_OPS](ctx, a)
        : await TOURNAMENT_OPS[op[1] as keyof typeof TOURNAMENT_OPS](ctx, a)
      // auto draw: a court that just opened gets its next game now; a problem here never undoes the action itself
      if (AUTO_DRAW_AFTER.has(op[1])) await autoFill(ctx).catch(e => console.error('picklehub auto draw', e))
      // ?with=state sends the fresh screen back with the answer, so the app needs no second trip to show the change
      if (url.searchParams.get('with') !== 'state') return ok(data)
      const state = await clubState(ctx).catch(() => null)
      return new Response(JSON.stringify({ ok: true, data, state }), { status: 200, headers: HEADERS })
    }
    throw err('PH_NOT_FOUND', 'Unknown API route.')
  } catch (e) {
    if (e instanceof PHError) return fail(e)
    console.error('picklehub api error', e)
    return fail(new PHError('PH_NETWORK', 'Something went wrong on the server. Try again.'))
  }
}

export { newId }
