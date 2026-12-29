/**
 * Player accounts and the club directory.
 *
 *   POST /api/me/signup   { username, password, display_name }  -> { token, member }
 *   POST /api/me/signin   { username, password }                -> { token, member }
 *   POST /api/me/signout
 *   GET  /api/me                                                -> profile, clubs, upcoming games
 *   POST /api/me/profile  { display_name, area, gender, level }
 *   POST /api/me/photo    { image: data URL | null }
 *   POST /api/me/password { current, next }
 *   POST /api/me/delete   { password }                         -> deletes the account; past games stay under "Former player"
 *   GET  /api/photos/:key                                       -> the photo (only people shown the key can load it)
 *   GET  /api/games                                             -> live and upcoming games of clubs in club search
 *   GET  /api/checkin/:key                                      -> the club whose live game uses this check-in code (short QR link)
 *   GET  /api/clubs?q=                                          -> clubs that turned on club search
 *   GET  /api/clubs/:slug?i=invite                              -> club profile and upcoming games (the invite key shows an unlisted club)
 *   GET  /api/clubs/:slug/names?i=invite                        -> players the club added by hand that no account has yet
 *   POST /api/clubs/:slug/join     { message, invite, player_id } -> pending, or approved when the club is open (player_id: "this is me", always waits for the club)
 *   POST /api/clubs/:slug/checkin  { key }                      -> joins the club and the queue; returns a club sign-in
 *   POST /api/clubs/:slug/enter                                 -> club sign-in for an approved player
 *   POST /api/clubs/:slug/rsvp     { session_id, going }
 *   POST /api/clubs/:slug/leave
 */
import { clubStars } from './stars'
import type { DB } from './db'
import type { Ctx, MemberRow } from './ops'
import { checkIn, inviteKeyOf, joinClub, leaveClub, setRsvp, syncMemberToClubs } from './ops'
import { answerLinkInvite } from './links'
import { nameMatch } from '../domain/names'
import { EVENT_LIMITS, cancelEvent, eventPage, joinEvent, soft } from './events'
import { STREAK_SQL, streakOf } from '../domain/streak'
import { CHECKIN_KEY, SITE_ADMINS, cleanName, err, idArg, newCheckinKey, newId, newToken, oneOf, optStr, parse, row, rows, sha256, st } from './util'

export interface MemberEnv { DB: DB }
type Out = { data: unknown; status?: number } | Response
type ReadBody = (limit?: number) => Promise<Record<string, unknown>>

const TOKEN_DAYS = 90, CLUB_TOKEN_DAYS = 60, DAY = 864e5
/** Limits that keep sign-ups, sign-in guessing and join requests in check. Exported so tests can see them. */
export const MEMBER_LIMITS = { signupsPerAddressPerDay: 5, failedSigninsPerName: 8, failedSigninsPerAddress: 30, signinWindowMs: 15 * 60_000, joinRequestsPerDay: 10 }
const ITERATIONS = 100_000 // the most that Cloudflare Workers allow for PBKDF2
/** Players pick Male or Female. Older profiles may still hold 'lgbt' or 'unspecified'; those play in open games until they pick. */
const MEMBER_GENDERS = ['male', 'female'] as const
const PHOTO_TYPES: Record<string, string> = { '/9j/': 'image/jpeg', iVBOR: 'image/png', UklGR: 'image/webp' }

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('')
const unhex = (s: string) => new Uint8Array(s.match(/../g)!.map(h => parseInt(h, 16)))
export async function hashPassword(password: string, saltHex = hex(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations: ITERATIONS }, key, 256)
  return { hash: hex(bits), salt: saltHex }
}
function sameText(a: string, b: string) {
  let d = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return d === 0
}

export function username(v: unknown) {
  const u = typeof v === 'string' ? v.trim().toLowerCase() : ''
  if (!/^[a-z0-9][a-z0-9_.]{2,23}$/.test(u)) throw err('PH_INVALID', 'Username must be 3 to 24 letters, digits, dots or underscores.')
  return u
}
export function password(v: unknown, field = 'Password') {
  if (typeof v !== 'string' || v.length < 8 || v.length > 128) throw err('PH_INVALID', `${field} must be 8 to 128 characters.`)
  return v
}
export function displayName(v: unknown) {
  if (typeof v !== 'string' || cleanName(v).length < 1 || cleanName(v).length > 40) throw err('PH_INVALID', 'Name must be 1 to 40 characters.')
  return cleanName(v)
}

async function countRecent(db: DB, kind: string, key: string, since: number) {
  const r = await row<{ n: number }>(db, 'SELECT count(*) n FROM rate_events WHERE kind = ? AND key_hash = ? AND created_at > ?', kind, await sha256(`${kind}:${key}`), since)
  return r?.n ?? 0
}
async function note(db: DB, kind: string, key: string, now: number) {
  await db.batch([st(db, 'INSERT INTO rate_events (kind, key_hash, created_at) VALUES (?, ?, ?)', kind, await sha256(`${kind}:${key}`), now),
    st(db, 'DELETE FROM rate_events WHERE created_at < ?', now - 2 * DAY)])
}

interface Member extends MemberRow { username: string; area: string | null; pass_hash: string; pass_salt: string }
const PROFILE = 'm.id, m.username, m.display_name, m.area, m.gender, coalesce(m.play_level, m.level) AS level, ph.photo_key'
const profileOf = (db: DB, id: string) => row(db, `SELECT ${PROFILE} FROM members m LEFT JOIN member_photos ph ON ph.member_id = m.id WHERE m.id = ?`, id)

async function newMemberToken(db: DB, memberId: string, now: number) {
  const token = newToken()
  await db.batch([st(db, 'INSERT INTO member_sessions (token_hash, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)', await sha256(token), memberId, now, now + TOKEN_DAYS * DAY),
    st(db, 'DELETE FROM member_sessions WHERE expires_at < ?', now)])
  return { token, expires_at: now + TOKEN_DAYS * DAY }
}

export async function signedIn(req: Request, db: DB, now: number, required: true): Promise<Member>
export async function signedIn(req: Request, db: DB, now: number, required: false): Promise<Member | null>
export async function signedIn(req: Request, db: DB, now: number, required: boolean): Promise<Member | null> {
  const h = req.headers.get('Authorization') ?? ''
  if (!h.startsWith('Bearer ') || h.length > 200) { if (required) throw err('PH_AUTH', 'Sign in to your player account.'); return null }
  const m = await row<Member & { expires_at: number }>(db,
    'SELECT m.*, s.expires_at FROM member_sessions s JOIN members m ON m.id = s.member_id WHERE s.token_hash = ?', await sha256(h.slice(7)))
  if (!m || m.expires_at < now) { if (required) throw err('PH_AUTH', 'Your sign-in has ended. Sign in to your player account again.'); return null }
  // play_level holds what the player picked, Novice included; the older level column only knows three
  const pl = (m as { play_level?: string | null }).play_level
  return pl ? { ...m, level: pl } : m
}

const clubBySlug = async (db: DB, slug: string) => {
  const c = await row<{ id: string; name: string; slug: string; area: string | null; about: string | null; listed: number; join_policy: string; public_visibility: number; timezone: string; settings: string }>(db,
    'SELECT id, name, slug, area, about, listed, join_policy, public_visibility, timezone, settings FROM clubs WHERE slug = ?', slug)
  if (!c) throw err('PH_NOT_FOUND', 'Club not found.')
  return c
}
const invitedBy = (club: { settings: string }, key: unknown) => {
  const k = inviteKeyOf(club)
  return !!k && typeof key === 'string' && key.toLowerCase() === k
}
const clubCtx = (db: DB, clubId: string, m: Member, extra: Partial<Ctx> = {}): Ctx =>
  ({ db, clubId, role: 'player', actor: `member:${m.id}`, actorLabel: m.display_name, now: () => Date.now(), ...extra })

/** Signs an approved player into the club itself, the same way an access code does. */
export async function clubSignIn(db: DB, club: { id: string; name: string; slug: string }, codeId: string, label: string, now: number, role = 'player') {
  const token = newToken()
  await db.batch([st(db, 'INSERT INTO auth_sessions (token_hash, club_id, code_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', await sha256(token), club.id, codeId, now, now + CLUB_TOKEN_DAYS * DAY),
    st(db, 'UPDATE access_codes SET last_used_at = ? WHERE id = ?', now, codeId)])
  return { token, role, label, club: { id: club.id, name: club.name, slug: club.slug }, expires_at: now + CLUB_TOKEN_DAYS * DAY }
}

/** The sign-up link (and price) of each game that has a page, so lists can send people there. */
async function eventKeys(db: DB, ids: string[]) {
  if (!ids.length) return new Map<string, { event_key: string; fee: number; my_signup?: string }>()
  const list = await soft(rows<{ session_id: string; share_key: string; fee: number }>(db, `SELECT session_id, share_key, fee FROM game_events WHERE session_id IN (${ids.map(() => '?').join(',')})`, ...ids), [])
  return new Map(list.map(e => [e.session_id, { event_key: e.share_key, fee: e.fee }]))
}

export async function handleMember(req: Request, env: MemberEnv, path: string, url: URL, now: number, readBody: ReadBody): Promise<Out | null> {
  const db = env.DB
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown'
  const POST = req.method === 'POST', GET = req.method === 'GET'

  const photo = /^\/api\/photos\/([a-f0-9]{32})$/.exec(path)
  if (GET && photo) {
    const p = await row<{ mime: string; data: string }>(db, 'SELECT mime, data FROM member_photos WHERE photo_key = ?', photo[1])
    if (!p) throw err('PH_NOT_FOUND', 'Photo not found.')
    const bytes = Uint8Array.from(atob(p.data), c => c.charCodeAt(0))
    return new Response(bytes, { headers: { 'Content-Type': p.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } })
  }

  // ---- account ---------------------------------------------------------------
  if (POST && path === '/api/me/signup') {
    const a = await readBody()
    if (typeof a.website === 'string' && a.website.trim()) throw err('PH_INVALID', 'Could not make the account.')
    const u = username(a.username), pw = password(a.password), name = displayName(a.display_name ?? a.username)
    if (await countRecent(db, 'signup', ip, now - DAY) >= MEMBER_LIMITS.signupsPerAddressPerDay) throw err('PH_LIMIT', 'Too many new accounts from here today. Try again tomorrow.')
    if (await row(db, 'SELECT 1 FROM members WHERE username = ?', u)) throw err('PH_CONFLICT', 'That username is taken. Pick another.')
    const { hash, salt } = await hashPassword(pw)
    const id = newId()
    try {
      await db.batch([st(db, "INSERT INTO members (id, username, display_name, pass_hash, pass_salt, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'beginner', ?, ?)", id, u, name, hash, salt, now, now)])
    } catch (e) {
      if (/members\.username/.test(String((e as Error).message))) throw err('PH_CONFLICT', 'That username is taken. Pick another.')
      throw e
    }
    await note(db, 'signup', ip, now)
    return { data: { ...await newMemberToken(db, id, now), member: await profileOf(db, id) }, status: 201 }
  }

  if (POST && path === '/api/me/signin') {
    const a = await readBody()
    const u = typeof a.username === 'string' ? a.username.trim().toLowerCase() : ''
    const pw = typeof a.password === 'string' ? a.password : ''
    const since = now - MEMBER_LIMITS.signinWindowMs
    if (await countRecent(db, 'signin', u, since) >= MEMBER_LIMITS.failedSigninsPerName || await countRecent(db, 'signin-ip', ip, since) >= MEMBER_LIMITS.failedSigninsPerAddress)
      throw err('PH_LIMIT', 'Too many wrong tries. Wait 15 minutes, then try again.')
    const m = u && pw.length <= 128 ? await row<Member>(db, 'SELECT * FROM members WHERE username = ?', u) : null
    // hash even when the name is unknown, so the reply time does not tell which names exist
    const { hash } = await hashPassword(pw || 'x', m?.pass_salt ?? '00000000000000000000000000000000')
    if (!m || !sameText(hash, m.pass_hash)) {
      await note(db, 'signin', u, now); await note(db, 'signin-ip', ip, now)
      throw err('PH_AUTH', 'That username or password is not right.')
    }
    return { data: { ...await newMemberToken(db, m.id, now), member: await profileOf(db, m.id) } }
  }

  if (path.startsWith('/api/me')) {
    const m = await signedIn(req, db, now, true)
    if (POST && path === '/api/me/signout') {
      await db.prepare('DELETE FROM member_sessions WHERE token_hash = ?').bind(await sha256((req.headers.get('Authorization') ?? '').slice(7))).run()
      return { data: {} }
    }
    if (GET && path === '/api/me') return { data: await mySummary(db, m, now) }
    if (POST && path === '/api/me/profile') {
      const a = await readBody()
      const next = {
        display_name: a.display_name === undefined ? m.display_name : displayName(a.display_name),
        area: a.area === undefined ? m.area : optStr(a.area, 'Area', 80),
        gender: a.gender === undefined ? m.gender : oneOf(a.gender, 'Gender', MEMBER_GENDERS),
        // players do not set their own level any more: everyone starts as a Beginner, and ratings move only with ranked games
        level: m.level,
      }
      await db.batch([st(db, 'UPDATE members SET display_name = ?, area = ?, gender = ?, updated_at = ? WHERE id = ?',
        next.display_name, next.area, next.gender, now, m.id)])
      await syncMemberToClubs(db, { id: m.id, display_name: next.display_name, gender: next.gender, level: next.level }, now)
      return { data: await profileOf(db, m.id) }
    }
    if (POST && path === '/api/me/photo') {
      const a = await readBody(300_000)
      if (a.image === null) {
        await db.batch([st(db, 'DELETE FROM member_photos WHERE member_id = ?', m.id), ...await bumpClubs(db, m.id)])
        return { data: await profileOf(db, m.id) }
      }
      const parsed = typeof a.image === 'string' ? /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(a.image) : null
      if (!parsed) throw err('PH_INVALID', 'Send the photo as a JPEG, PNG or WebP picture.')
      const data = parsed[1]
      if (data.length > 270_000) throw err('PH_INVALID', 'That photo is too big. Pick a smaller one.')
      const mime = Object.entries(PHOTO_TYPES).find(([sig]) => data.startsWith(sig))?.[1]
      if (!mime) throw err('PH_INVALID', 'That file is not a picture PickleHub can use.')
      await db.batch([st(db, `INSERT INTO member_photos (member_id, photo_key, mime, data, updated_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(member_id) DO UPDATE SET photo_key = excluded.photo_key, mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`, m.id, newId(), mime, data, now),
        ...await bumpClubs(db, m.id)])
      return { data: await profileOf(db, m.id) }
    }
    if (POST && path === '/api/me/password') {
      const a = await readBody()
      const cur = await hashPassword(typeof a.current === 'string' ? a.current : '', m.pass_salt)
      if (!sameText(cur.hash, m.pass_hash)) throw err('PH_INVALID', 'Your current password is not right.')
      const { hash, salt } = await hashPassword(password(a.next, 'New password'))
      const keep = await sha256((req.headers.get('Authorization') ?? '').slice(7))
      // a new password signs out every other device
      await db.batch([st(db, 'UPDATE members SET pass_hash = ?, pass_salt = ?, updated_at = ? WHERE id = ?', hash, salt, now, m.id),
        st(db, 'DELETE FROM member_sessions WHERE member_id = ? AND token_hash <> ?', m.id, keep)])
      return { data: {} }
    }
    if (POST && path === '/api/me/delete') {
      const a = await readBody()
      const cur = await hashPassword(typeof a.password === 'string' ? a.password : '', m.pass_salt)
      if (!sameText(cur.hash, m.pass_hash)) throw err('PH_INVALID', 'Your password is not right.')
      await deleteMember(db, m.id, now)
      return { data: {} }
    }
    throw err('PH_NOT_FOUND', 'Unknown API route.')
  }

  // ---- club directory ----------------------------------------------------------
  // Games on the main page. Only clubs that turned on club search show here.
  // Live games show scores and court names, never player names; the club's own board shows more when it is public.
  if (GET && path === '/api/games') {
    const live = await rows<{ session_id: string }>(db, `SELECT s.id AS session_id, c.slug, c.name AS club_name, c.area, s.title, s.starts_at,
        c.public_visibility AS board,
        (SELECT count(*) FROM queue_entries q WHERE q.session_id = s.id AND q.state <> 'left') AS players,
        (SELECT count(*) FROM session_courts sc WHERE sc.session_id = s.id AND sc.available = 1) AS courts
      FROM sessions s JOIN clubs c ON c.id = s.club_id
      WHERE c.listed = 1 AND s.state = 'active' ORDER BY s.starts_at DESC LIMIT 12`)
    const ids = live.map(l => l.session_id)
    const scores = ids.length ? await rows<{ session_id: string }>(db, `SELECT m.session_id, co.name AS court, m.score_a, m.score_b, m.target_points, m.status
        FROM matches m JOIN session_courts sc ON sc.id = m.session_court_id JOIN courts co ON co.id = sc.court_id
        WHERE m.session_id IN (${ids.map(() => '?').join(',')}) AND m.status IN ('assigned', 'in_progress')
        ORDER BY sc.display_order`, ...ids) : []
    const upcoming = await rows(db, `SELECT s.id, c.slug, c.name AS club_name, c.area, s.title, s.scheduled_at, s.planned_end, s.location, s.capacity,
        (SELECT count(*) FROM session_rsvps r WHERE r.session_id = s.id) AS going_count
      FROM sessions s JOIN clubs c ON c.id = s.club_id
      WHERE c.listed = 1 AND s.state = 'draft' AND s.scheduled_at > ? AND s.scheduled_at < ?
      ORDER BY s.scheduled_at LIMIT 24`, now - 2 * 3_600_000, now + 30 * DAY)
    return { data: {
      live: live.map(l => ({ ...l, board: !!(l as { board?: number }).board, matches: scores.filter(m => m.session_id === l.session_id).map(({ session_id: _s, ...m }) => m) })),
      upcoming,
    } }
  }

  // The QR code holds a short link (/q/<key>); this finds which club it belongs to.
  const qk = /^\/api\/checkin\/([a-z0-9]{12,32})$/.exec(path)
  if (GET && qk) {
    const hit = CHECKIN_KEY.test(qk[1]) ? await row<{ slug: string }>(db,
      "SELECT c.slug FROM sessions s JOIN clubs c ON c.id = s.club_id WHERE s.state = 'active' AND s.checkin_key = ?", qk[1])
      // the club's fixed code works any time, also when no session is on, so the player sees a kind message and not an error
      ?? await row<{ slug: string }>(db, FIXED_CLUB, qk[1]) : null
    if (!hit) throw err('PH_NOT_FOUND', 'This check-in code is not working now. Ask the organizer to show the latest one.')
    return { data: { slug: hit.slug } }
  }

  if (GET && path === '/api/clubs') {
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60)
    const like = `%${q.replace(/[\\%_]/g, c => '\\' + c)}%`
    const list = await rows(db, `SELECT c.slug, c.name, c.area, c.about, c.join_policy,
        (SELECT count(*) FROM club_members cm WHERE cm.club_id = c.id AND cm.status = 'approved') AS members,
        (SELECT min(s.scheduled_at) FROM sessions s WHERE s.club_id = c.id AND s.state = 'draft' AND s.scheduled_at > ?) AS next_game,
        EXISTS (SELECT 1 FROM sessions s WHERE s.club_id = c.id AND s.state = 'active') AS live
      FROM clubs c WHERE c.listed = 1 AND (? = '' OR c.name LIKE ? ESCAPE '\\' OR c.area LIKE ? ESCAPE '\\')
      ORDER BY live DESC, next_game IS NULL, next_game, c.name LIMIT 40`, now, q, like, like)
    return { data: list }
  }

  // ---- a scheduled game's sign-up page ---------------------------------------------
  const ev = /^\/api\/e\/([a-z0-9]{12})(?:\/(join|cancel))?$/.exec(path)
  if (ev) {
    if (GET && !ev[2]) {
      const m = await signedIn(req, db, now, false)
      return { data: await eventPage(db, ev[1], m?.id ?? null) }
    }
    if (!POST || !ev[2]) throw err('PH_NOT_FOUND', 'Unknown API route.')
    const m = await signedIn(req, db, now, true)
    const ctxOf = (clubId: string) => clubCtx(db, clubId, m)
    if (ev[2] === 'join') {
      if (await countRecent(db, 'event', m.id, now - DAY) >= EVENT_LIMITS.signupsPerDay) throw err('PH_LIMIT', 'You signed up for many games today. Try again tomorrow.')
      const r = await joinEvent(ctxOf, db, ev[1], m.id, await readBody())
      await note(db, 'event', m.id, now)
      return { data: r }
    }
    return { data: await cancelEvent(ctxOf, db, ev[1], m.id) }
  }

  const cm = /^\/api\/clubs\/([a-z0-9-]{3,48})(?:\/(join|checkin|enter|rsvp|leave|names|link))?$/.exec(path)
  if (!cm) return null
  const club = await clubBySlug(db, cm[1])
  const action = cm[2]

  if (GET && !action) {
    const m = await signedIn(req, db, now, false)
    const link = m ? await row<{ status: string; revoked_at: number | null; claim: string | null }>(db,
      `SELECT cm.status, ac.revoked_at, CASE WHEN cm.status = 'pending' AND p.member_id IS NULL THEN p.display_name END AS claim
         FROM club_members cm LEFT JOIN access_codes ac ON ac.id = cm.access_code_id LEFT JOIN players p ON p.id = cm.player_id
        WHERE cm.club_id = ? AND cm.member_id = ?`, club.id, m.id) : null
    const status = link ? (link.status === 'approved' && link.revoked_at ? 'left' : link.status) : null
    const invited = invitedBy(club, url.searchParams.get('i'))
    const base = { slug: club.slug, name: club.name, join_policy: club.join_policy, listed: !!club.listed, my_status: status, my_claim: link?.claim ?? null, board: !!club.public_visibility, invited }
    // a club that stays out of search shows only its name to people who are not in it, unless they came with its invite link
    if (!club.listed && !invited && status !== 'approved') return { data: { ...base, area: null, about: null, upcoming: [], live: false } }
    const upcoming = await rows<{ id: string }>(db, `SELECT s.id, s.title, s.scheduled_at, s.planned_end, s.location, s.capacity,
        (SELECT count(*) FROM session_rsvps r WHERE r.session_id = s.id) AS going_count,
        EXISTS (SELECT 1 FROM session_rsvps r WHERE r.session_id = s.id AND r.member_id = ?) AS i_am_going
      FROM sessions s WHERE s.club_id = ? AND s.state = 'draft' AND s.scheduled_at > ? ORDER BY s.scheduled_at LIMIT 20`, m?.id ?? '', club.id, now - 12 * 3_600_000)
    const live = await row(db, "SELECT title FROM sessions WHERE club_id = ? AND state = 'active'", club.id)
    const pages = await eventKeys(db, upcoming.map(u => u.id))
    return { data: { ...base, area: club.area, about: club.about, upcoming: upcoming.map(u => ({ ...u, i_am_going: !!(u as { i_am_going?: number }).i_am_going, ...pages.get(u.id) })), live: !!live } }
  }

  // Players the club added by hand that no account has yet, so a new account can say "this is me".
  // Only someone signed in who can see the club (in search, with its invite link, or already asking) gets the names.
  if (GET && action === 'names') {
    const m = await signedIn(req, db, now, true)
    const link = await row(db, 'SELECT 1 FROM club_members WHERE club_id = ? AND member_id = ?', club.id, m.id)
    if (!club.listed && !invitedBy(club, url.searchParams.get('i')) && !link) throw err('PH_FORBIDDEN', 'Open the club with its invite link.')
    return { data: await rows(db, 'SELECT id, display_name FROM players WHERE club_id = ? AND member_id IS NULL AND archived_at IS NULL ORDER BY display_name COLLATE NOCASE LIMIT 500', club.id) }
  }

  if (!POST || !action || action === 'names') throw err('PH_NOT_FOUND', 'Unknown API route.')
  const m = await signedIn(req, db, now, true)
  const a = await readBody()

  if (action === 'join') {
    if (await countRecent(db, 'join', m.id, now - DAY) >= MEMBER_LIMITS.joinRequestsPerDay) throw err('PH_LIMIT', 'You have asked to join many clubs today. Try again tomorrow.')
    // the invite link shows the club and its games, but the club still says yes to each new player
    const claim = a.player_id === undefined ? undefined : a.player_id === null ? null : idArg(a.player_id, 'Player')
    const r = await joinClub(clubCtx(db, club.id, m), m, { message: a.message, claim })
    await note(db, 'join', m.id, now)
    return { data: { status: r.status } }
  }

  if (action === 'checkin') {
    const key = typeof a.key === 'string' && CHECKIN_KEY.test(a.key) ? a.key : ''
    const s = key ? await checkinSession(db, club, key) : null
    if (!s) throw err('PH_FORBIDDEN', 'This check-in code is not working now. Ask the organizer to show the latest one.')
    // someone new to the club: look for a player the club added by hand with the same or a close name, and ask "Is this you?"
    const mine = await row<{ status: string; player_id: string | null; revoked_at: number | null }>(db,
      'SELECT cm.status, cm.player_id, ac.revoked_at FROM club_members cm LEFT JOIN access_codes ac ON ac.id = cm.access_code_id WHERE cm.club_id = ? AND cm.member_id = ?', club.id, m.id)
    const settled = mine?.status === 'approved' && !mine.revoked_at
    let claim: string | undefined
    // an account that already has a player here (from before, or one it asked for) keeps that one
    if (!settled && !mine?.player_id) {
      const free = await rows<{ id: string; display_name: string; current_rating: number; games: number }>(db,
        `SELECT p.id, p.display_name, p.current_rating, (SELECT count(*) FROM match_players mp WHERE mp.player_id = p.id) AS games
           FROM players p WHERE p.club_id = ? AND p.member_id IS NULL AND p.archived_at IS NULL LIMIT 2000`, club.id)
      const matches = free.map(p => ({ ...p, score: nameMatch(p.display_name, m.display_name) })).filter(p => p.score > 0)
        .sort((x, y) => y.score - x.score || y.games - x.games).slice(0, 5)
      if (typeof a.player_id === 'string') {
        const pid = idArg(a.player_id, 'Player')
        if (!matches.some(p => p.id === pid)) throw err('PH_CONFLICT', 'That name does not match your account name. Ask the organizer to link you in Admin.')
        claim = pid
      } else if (a.new !== true && matches.length) {
        return { data: { pick: matches.map(p => ({ id: p.id, display_name: p.display_name, rating: p.current_rating, games: p.games, exact: p.score === 2 })), session: s.title } }
      }
    }
    const j = await joinClub(clubCtx(db, club.id, m), m, claim ? { atCourts: true, claim, claimNow: true } : { atCourts: true })
    const ctx = clubCtx(db, club.id, m, { actor: j.access_code_id!, playerId: j.player_id })
    const q = await checkIn(ctx, { session_id: s.id, player_id: j.player_id, checkin_key: s.checkin_key }) as { state: string }
    const ahead = await row<{ n: number }>(db, `SELECT count(*) n FROM queue_entries a JOIN queue_entries b ON b.session_id = a.session_id
        WHERE a.session_id = ? AND a.player_id = ? AND b.state = 'waiting' AND b.player_id <> a.player_id AND b.eligible_since < a.eligible_since`, s.id, j.player_id)
    return { data: { session: s.title, state: q.state, ahead: ahead?.n ?? 0, auth: await clubSignIn(db, club, j.access_code_id!, m.display_name, now) } }
  }

  if (action === 'enter') {
    const link = await row<{ status: string; access_code_id: string | null; revoked_at: number | null }>(db,
      'SELECT cm.status, cm.access_code_id, ac.revoked_at FROM club_members cm LEFT JOIN access_codes ac ON ac.id = cm.access_code_id WHERE cm.club_id = ? AND cm.member_id = ?', club.id, m.id)
    if (link?.status !== 'approved' || !link.access_code_id || link.revoked_at) throw err('PH_FORBIDDEN', link?.status === 'pending' ? 'The club has not answered your request yet.' : 'You are not in this club.')
    return { data: await clubSignIn(db, club, link.access_code_id, m.display_name, now) }
  }

  if (action === 'rsvp') return { data: await setRsvp(clubCtx(db, club.id, m), m.id, idArg(a.session_id, 'Game'), a.going === true) }
  if (action === 'leave') return { data: await leaveClub(clubCtx(db, club.id, m), m.id) }
  if (action === 'link') {
    const me = await row<MemberRow & { id: string }>(db, 'SELECT id, display_name, gender, coalesce(play_level, level) AS level FROM members WHERE id = ?', m.id)
    return { data: await answerLinkInvite(clubCtx(db, club.id, m), me!, a) }
  }
  throw err('PH_NOT_FOUND', 'Unknown API route.')
}

/** Deletes a player account. Scores and ratings stay in each club's history so other players' records stay true,
 * but the club's player row loses the name and contact details and is archived. */
export async function deleteMember(db: DB, memberId: string, now: number) {
  // Scores and ratings stay in each club's history so other players' records stay true,
  // but the club's player row loses the name and contact details and is archived.
  const links = await rows<{ club_id: string; player_id: string | null; access_code_id: string | null }>(db,
    'SELECT club_id, player_id, access_code_id FROM club_members WHERE member_id = ?', memberId)
  const stmts = []
  for (const l of links) {
    if (l.player_id) stmts.push(
      st(db, "UPDATE players SET display_name = 'Former player', name_key = ?, email = NULL, phone = NULL, archived_at = coalesce(archived_at, ?), updated_at = ? WHERE id = ? AND club_id = ?",
        `former player ${l.player_id.slice(0, 8)}`, now, now, l.player_id, l.club_id),
      st(db, "UPDATE queue_entries SET state = 'left' WHERE player_id = ? AND state IN ('waiting', 'resting')", l.player_id),
      st(db, "UPDATE match_proposals SET status = 'stale' WHERE club_id = ? AND status = 'open'", l.club_id))
    if (l.access_code_id) stmts.push(
      st(db, "UPDATE access_codes SET label = 'Former player', revoked_at = coalesce(revoked_at, ?) WHERE id = ?", now, l.access_code_id),
      st(db, 'DELETE FROM auth_sessions WHERE code_id = ?', l.access_code_id))
    stmts.push(st(db, 'UPDATE clubs SET write_seq = write_seq + 1 WHERE id = ?', l.club_id))
  }
  // the photo, sign-ins, club links and game replies go with the account
  for (const t of ['member_photos', 'member_sessions', 'club_members', 'session_rsvps', 'event_signups']) stmts.push(st(db, `DELETE FROM ${t} WHERE member_id = ?`, memberId))
  stmts.push(st(db, 'DELETE FROM members WHERE id = ?', memberId))
  await db.batch(stmts)
}

const FIXED_CLUB = "SELECT slug FROM clubs WHERE json_extract(settings, '$.checkin_fixed') = 1 AND json_extract(settings, '$.checkin_club_key') = ?"

/** Which session a check-in code leads to. A session's own code works while that session is on.
 *  The club's fixed code (when the club uses one) works for whichever session is on. With no session on, it says so kindly. */
async function checkinSession(db: DB, club: { id: string; name: string; settings: string }, key: string) {
  const own = await row<{ id: string; title: string; checkin_key: string }>(db, "SELECT id, title, checkin_key FROM sessions WHERE club_id = ? AND state = 'active' AND checkin_key = ?", club.id, key)
  if (own) return own
  const set = parse<{ checkin_fixed?: unknown; checkin_club_key?: unknown }>(club.settings, {})
  if (set.checkin_fixed !== 1 || set.checkin_club_key !== key) return null
  const live = await row<{ id: string; title: string; checkin_key: string | null }>(db, "SELECT id, title, checkin_key FROM sessions WHERE club_id = ? AND state = 'active'", club.id)
  if (!live) {
    throw err('PH_UNAVAILABLE', `No game is on at ${club.name} right now. When the organizer starts the game, scan the code again.`)
  }
  // a session from before every session had a code: give it one, so the queue check below works the same way
  if (!live.checkin_key) {
    await db.batch([st(db, 'UPDATE sessions SET checkin_key = ? WHERE id = ? AND checkin_key IS NULL', newCheckinKey(), live.id)])
    const again = await row<{ checkin_key: string }>(db, 'SELECT checkin_key FROM sessions WHERE id = ?', live.id)
    return { ...live, checkin_key: again!.checkin_key }
  }
  return { ...live, checkin_key: live.checkin_key }
}

/** A new photo shows in every club this player is in. */
async function bumpClubs(db: DB, memberId: string) {
  return [st(db, "UPDATE clubs SET write_seq = write_seq + 1 WHERE id IN (SELECT club_id FROM club_members WHERE member_id = ? AND status = 'approved')", memberId)]
}

/**
 * The player's place on a club's board, the same order as the Rankings page: everyone with a ranked game,
 * by star rank, then rating, then point difference. Players who match on all three share a place. No place until the first ranked game.
 */
async function placeIn(db: DB, clubId: string, playerId: string, rating: number) {
  const g = "(SELECT mp.player_id, count(*) AS n, sum(CASE WHEN mp.team = 'A' THEN m.score_a - m.score_b ELSE m.score_b - m.score_a END) AS d FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE m.club_id = ? AND m.status = 'completed' AND m.ranked = 1 GROUP BY mp.player_id)"
  const mine = await row<{ n: number; d: number }>(db, `SELECT n, d FROM ${g} WHERE player_id = ?`, clubId, playerId)
  const settings = await row<{ settings: string }>(db, 'SELECT settings FROM clubs WHERE id = ?', clubId)
  let minGames = 10
  try { const v = JSON.parse(settings?.settings ?? '{}').min_rank_games; if (typeof v === 'number') minGames = v } catch { /* keep the default */ }
  if (!mine?.n) return { place: null, field: null, ranked_games: 0, min_games: minGames }
  // same order as Rankings: star rank first, then rating, then point difference
  const all = await rows<{ player_id: string; d: number; current_rating: number }>(db,
    `SELECT g.player_id, g.d, p.current_rating FROM ${g} g JOIN players p ON p.id = g.player_id WHERE p.archived_at IS NULL`, clubId)
  const stars = await clubStars(db, clubId)
  const key = (x: { player_id: string; d: number; current_rating: number }) => [stars.of(x.player_id).score, x.current_rating, x.d ?? 0]
  const me = key({ player_id: playerId, d: mine.d ?? 0, current_rating: rating })
  const ahead = all.filter(x => { const k = key(x); return k[0] > me[0] || (k[0] === me[0] && (k[1] > me[1] || (k[1] === me[1] && k[2] > me[2]))) }).length
  const r = { field: all.length, ahead }
  return { place: (r?.ahead ?? 0) + 1, field: r?.field ?? 1, ranked_games: mine.n, min_games: minGames }
}

async function mySummary(db: DB, m: Member, now: number) {
  const clubs = await rows<{ club_id: string; status: string; revoked_at: number | null; player_id: string | null }>(db,
    `SELECT cm.club_id, cm.status, cm.player_id, cm.requested_at, cm.invited_at, (SELECT display_name FROM players ip WHERE ip.id = cm.player_id AND cm.invited_at IS NOT NULL) AS invite_name, c.slug, c.name, c.area, ac.revoked_at, ac.role, c.public_visibility AS board,
        (SELECT title FROM sessions s WHERE s.club_id = c.id AND s.state = 'active') AS live_title,
        (SELECT q.state FROM queue_entries q JOIN sessions s ON s.id = q.session_id WHERE s.club_id = c.id AND s.state = 'active' AND q.player_id = cm.player_id) AS queue_state
      FROM club_members cm JOIN clubs c ON c.id = cm.club_id LEFT JOIN access_codes ac ON ac.id = cm.access_code_id
     WHERE cm.member_id = ? AND cm.status IN ('approved', 'pending') ORDER BY c.name`, m.id)
  const mine = await Promise.all(clubs.filter(c => c.status === 'pending' || !c.revoked_at).map(async c => {
    // the player's rating and winning or losing run in each club, for their own page
    const p = c.status === 'approved' && c.player_id ? await row<{ current_rating: number }>(db, 'SELECT current_rating FROM players WHERE id = ?', c.player_id) : null
    const games = p ? await rows<{ won: number }>(db, STREAK_SQL, c.player_id) : []
    const place = p ? await placeIn(db, c.club_id, c.player_id!, p.current_rating) : null
    const star = p ? (await clubStars(db, c.club_id)).of(c.player_id!) : null
    return { ...c, revoked_at: undefined, board: !!(c as { board?: number }).board, rating: p?.current_rating ?? null, star, streak: streakOf(games.map(g => !!g.won)), ...place }
  }))
  const ids = mine.filter(c => c.status === 'approved').map(c => c.club_id)
  const upcoming = ids.length ? await rows(db, `SELECT s.id, s.club_id, c.slug, c.name AS club_name, s.title, s.scheduled_at, s.planned_end, s.location, s.capacity,
        (SELECT count(*) FROM session_rsvps r WHERE r.session_id = s.id) AS going_count,
        EXISTS (SELECT 1 FROM session_rsvps r WHERE r.session_id = s.id AND r.member_id = ?) AS i_am_going
      FROM sessions s JOIN clubs c ON c.id = s.club_id WHERE s.club_id IN (${ids.map(() => '?').join(',')}) AND s.state = 'draft' AND s.scheduled_at > ?
     ORDER BY s.scheduled_at LIMIT 40`, m.id, ...ids, now - 12 * 3_600_000) : []
  const pages = await eventKeys(db, (upcoming as { id: string }[]).map(u => u.id))
  // games the player put their name down for, also in clubs they are not in yet
  const signups = await soft(rows(db, `SELECT e.status, e.guests, e.paid, g.share_key AS event_key, g.fee, s.title, s.scheduled_at, s.location, c.name AS club_name
      FROM event_signups e JOIN game_events g ON g.session_id = e.session_id JOIN sessions s ON s.id = e.session_id JOIN clubs c ON c.id = e.club_id
     WHERE e.member_id = ? AND e.status <> 'cancelled' AND s.state = 'draft' AND s.scheduled_at > ? ORDER BY s.scheduled_at LIMIT 20`, m.id, now - 12 * 3_600_000), [])
  return { member: await profileOf(db, m.id), site_admin: SITE_ADMINS.has(m.id), clubs: mine, signups,
    upcoming: (upcoming as { id: string }[]).map(u => ({ ...u, i_am_going: !!(u as { i_am_going?: number }).i_am_going, ...pages.get(u.id) })) }
}
