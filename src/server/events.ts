/**
 * Sign-up pages for scheduled games, like an event page in a group chat: price, venue, rules, spots and a waitlist.
 *
 *   GET  /api/e/:key            -> the page, no sign-in needed (secret link). Signed in, it also shows your own place.
 *   POST /api/e/:key/join       { guests, guest_names, note } -> on the list as waitlisted until the organizer confirms
 *   POST /api/e/:key/cancel     -> takes your name off
 *
 * Club ops (organizers): saveEvent, decideSignup, checkInSignups.
 * Nobody pays in the app. The page says how to pay, and the organizer confirms each player, usually after the payment.
 */
import type { DB, Stmt } from './db'
import { approveStmts, audit, clubSettings, eventNewsStmt, linkOf, mutate, newsOf, requireRole, type ClubRow, type Ctx, type MemberRow } from './ops'
import { levelRating } from '../domain/types'
import { cleanName, err, idArg, int, nameKey, newCheckinKey, newId, optStr, parse, row, rows, st } from './util'

export interface EventRow { session_id: string; club_id: string; share_key: string; fee: number; details: string | null; map_url: string | null; guests_max: number; created_at: number; updated_at: number }
export interface SignupRow {
  id: string; session_id: string; club_id: string; member_id: string; guests: number; guest_names: string; note: string | null
  status: 'pending' | 'confirmed' | 'cancelled'; paid: number; player_id: string | null; checked_in: number; created_at: number; updated_at: number; decided_by: string | null
}
export const EVENT_LIMITS = { details: 4000, guests: 3, fee: 100_000, note: 200, signupsPerDay: 20 }

/** Older databases have no event tables until migration 0006 runs. Reads then show no pages instead of failing. */
export const eventsMissing = (e: unknown) => /no such table: (game_events|event_signups)/.test(String((e as Error)?.message ?? e))
export async function soft<T>(p: Promise<T>, fallback: T): Promise<T> {
  try { return await p } catch (e) { if (eventsMissing(e)) return fallback; throw e }
}
async function guard<T>(p: Promise<T>): Promise<T> {
  try { return await p } catch (e) { if (eventsMissing(e)) throw err('PH_UNAVAILABLE', 'Sign-up pages are not set up on this server yet.'); throw e }
}

export function mapUrl(v: unknown): string | null {
  const u = optStr(v, 'Map link', 500)
  if (!u) return null
  let url: URL
  try { url = new URL(u) } catch { throw err('PH_INVALID', 'The map link must start with https://') }
  if (url.protocol !== 'https:') throw err('PH_INVALID', 'The map link must start with https://')
  return url.toString()
}
/** The parts of a page an organizer sets. Shared by scheduleSession and saveEvent. */
export function eventArgs(a: Record<string, unknown>) {
  const details = a.details == null || a.details === '' ? null : typeof a.details === 'string' && a.details.trim().length <= EVENT_LIMITS.details ? a.details.replace(/\r\n/g, '\n').trim() : (() => { throw err('PH_INVALID', `Details can be up to ${EVENT_LIMITS.details} characters.`) })()
  return {
    fee: a.fee == null || a.fee === '' ? 0 : int(a.fee, 'Price per player', 0, EVENT_LIMITS.fee),
    details,
    map_url: mapUrl(a.map_url),
    guests_max: a.guests_max == null || a.guests_max === '' ? 1 : int(a.guests_max, 'Guests', 0, EVENT_LIMITS.guests),
  }
}
export const eventInsert = (db: DB, sessionId: string, clubId: string, e: ReturnType<typeof eventArgs>, now: number, key = newCheckinKey()) =>
  st(db, 'INSERT INTO game_events (session_id, club_id, share_key, fee, details, map_url, guests_max, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    sessionId, clubId, key, e.fee, e.details, e.map_url, e.guests_max, now, now)

/** Make or change the sign-up page of a scheduled game. */
export async function saveEvent(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const sid = idArg(a.session_id, 'Game'), e = eventArgs(a), announce = a.announce === true
  return mutate(ctx, 'saveEvent', null, async club => {
    const s = await row<{ state: string; title: string; scheduled_at: number | null; starts_at: number }>(ctx.db, 'SELECT state, title, scheduled_at, starts_at FROM sessions WHERE id = ? AND club_id = ?', sid, club.id)
    if (!s) throw err('PH_NOT_FOUND', 'Game not found.')
    if (s.state === 'closed') throw err('PH_CONFLICT', 'This game is over.')
    const have = await guard(row<EventRow>(ctx.db, 'SELECT * FROM game_events WHERE session_id = ?', sid))
    const now = ctx.now()
    const key = have?.share_key ?? newCheckinKey()
    const news = announce ? [eventNewsStmt(ctx, club, sid, { title: s.title, at: s.scheduled_at ?? s.starts_at, details: e.details, key })]
      : newsOf(club).some(x => x.session_id === sid) && a.announce === false ? [eventNewsStmt(ctx, club, sid, null)] : []
    if (!have) return { stmts: [eventInsert(ctx.db, sid, club.id, e, now, key), ...news, audit(ctx, 'event.create', sid, { title: s.title, fee: e.fee })], result: { session_id: sid, share_key: key } }
    return {
      stmts: [st(ctx.db, 'UPDATE game_events SET fee = ?, details = ?, map_url = ?, guests_max = ?, updated_at = ? WHERE session_id = ?', e.fee, e.details, e.map_url, e.guests_max, now, sid),
        ...news, audit(ctx, 'event.update', sid, { title: s.title, fee: e.fee })],
      result: { session_id: sid, share_key: key },
    }
  })
}

/** Seats a sign-up takes: the player and their guests. */
const seats = (x: { guests: number }) => 1 + (x.guests || 0)
async function confirmedSeats(db: DB, sid: string, except = '') {
  const r = await row<{ n: number }>(db, "SELECT coalesce(sum(1 + guests), 0) n FROM event_signups WHERE session_id = ? AND status = 'confirmed' AND id <> ?", sid, except)
  return r?.n ?? 0
}

/** The club player of a member, letting them into the club first if they are not in it (keeping their own player from before). */
async function playerFor(ctx: Ctx, club: ClubRow, m: MemberRow, title: string): Promise<{ stmts: Stmt[]; playerId: string }> {
  const link = await linkOf(ctx, m.id)
  if (link?.status === 'approved' && !link.revoked_at && link.player_id) return { stmts: [], playerId: link.player_id }
  const own = link?.player_id ? await row<{ member_id: string | null }>(ctx.db, 'SELECT member_id FROM players WHERE id = ? AND club_id = ?', link.player_id, club.id) : null
  const linkId = link?.id ?? newId(), stmts: Stmt[] = []
  if (!link) stmts.push(st(ctx.db, "INSERT INTO club_members (id, club_id, member_id, status, message, requested_at) VALUES (?, ?, ?, 'pending', ?, ?)", linkId, club.id, m.id, `Signed up for ${title}`, ctx.now()))
  const ap = await approveStmts(ctx, club, m, linkId, own?.member_id === m.id ? link!.player_id : null)
  return { stmts: [...stmts, ...ap.stmts], playerId: ap.playerId }
}
const memberRow = (db: DB, id: string) => row<MemberRow>(db, 'SELECT id, display_name, gender, coalesce(play_level, level) AS level FROM members WHERE id = ?', id)

/**
 * The organizer confirms a player (usually once they paid), moves them back to the waitlist, or takes them off.
 * Confirming someone who is not in the club yet also lets them in, the same as saying yes to a join request,
 * so they have a player in the club for check-in and the queue on the day.
 */
export async function decideSignup(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.signup_id, 'Sign-up')
  const status = a.status === undefined ? undefined : a.status === 'pending' || a.status === 'confirmed' || a.status === 'cancelled' ? a.status : (() => { throw err('PH_INVALID', 'Pick confirmed, waitlist or remove.') })()
  const paid = a.paid === undefined ? undefined : a.paid === true
  return mutate(ctx, 'decideSignup', null, async club => {
    const x = await guard(row<SignupRow>(ctx.db, 'SELECT * FROM event_signups WHERE id = ? AND club_id = ?', id, club.id))
    if (!x) throw err('PH_NOT_FOUND', 'That sign-up is gone.')
    const s = await row<{ state: string; capacity: number | null; title: string }>(ctx.db, 'SELECT state, capacity, title FROM sessions WHERE id = ? AND club_id = ?', x.session_id, club.id)
    if (!s || s.state === 'closed') throw err('PH_CONFLICT', 'This game is over.')
    const m = await memberRow(ctx.db, x.member_id)
    if (!m) throw err('PH_NOT_FOUND', 'That player account is gone.')
    const now = ctx.now(), stmts: Stmt[] = []
    let playerId = x.player_id
    const next = status ?? x.status
    if (next === 'confirmed' && x.status !== 'confirmed') {
      if (s.capacity && a.over !== true && (await confirmedSeats(ctx.db, x.session_id, x.id)) + seats(x) > s.capacity)
        throw err('PH_FULL', `That goes over the ${s.capacity} spots. Confirm anyway?`)
      if (!playerId) { const p = await playerFor(ctx, club, m, s.title); stmts.push(...p.stmts); playerId = p.playerId }
    }
    stmts.push(st(ctx.db, 'UPDATE event_signups SET status = ?, paid = ?, player_id = ?, decided_by = ?, updated_at = ? WHERE id = ?',
      next, paid === undefined ? x.paid : paid ? 1 : 0, playerId, ctx.actorLabel, now, x.id),
      audit(ctx, 'event.signup', x.id, { name: m.display_name, status: next, paid: paid ?? !!x.paid }))
    // a free game fills a spot that opens from its waitlist
    if (x.status === 'confirmed' && next !== 'confirmed') {
      const ev = await row<{ fee: number }>(ctx.db, 'SELECT fee FROM game_events WHERE session_id = ?', x.session_id)
      if (ev && !ev.fee) stmts.push(...await promote(ctx, club, { session_id: x.session_id, capacity: s.capacity, title: s.title }, x.id))
    }
    return { stmts, result: { id: x.id, status: next, player_id: playerId } }
  })
}

const guestNames = (x: { guests: number; guest_names: string }, owner: string) => {
  const given = parse<unknown[]>(x.guest_names, []).filter((n): n is string => typeof n === 'string')
  return Array.from({ length: x.guests }, (_, i) => cleanName(given[i] ?? '') || `${owner.split(' ')[0]}'s guest${x.guests > 1 ? ` ${i + 1}` : ''}`)
}

/**
 * On the day: put confirmed players and their guests in the queue of the game that is on.
 * Guests become players of the club by name (an existing player with the same name is used).
 */
export async function checkInSignups(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const sid = idArg(a.session_id, 'Session')
  const only = Array.isArray(a.signup_ids) ? new Set(a.signup_ids.filter((v): v is string => typeof v === 'string')) : null
  return mutate(ctx, 'checkInSignups', null, async club => {
    const s = await row<{ state: string; queue_seq: number }>(ctx.db, 'SELECT state, queue_seq FROM sessions WHERE id = ? AND club_id = ?', sid, club.id)
    if (!s || s.state !== 'active') throw err('PH_CONFLICT', 'Start the game first, then check players in.')
    const list = (await guard(rows<SignupRow & { display_name: string }>(ctx.db,
      `SELECT e.*, m.display_name FROM event_signups e JOIN members m ON m.id = e.member_id WHERE e.session_id = ? AND e.status = 'confirmed' ORDER BY e.created_at`, sid)))
      .filter(x => !only || only.has(x.id))
    if (!list.length) return { stmts: [], result: { checked_in: 0 } }
    const now = ctx.now(), stmts: Stmt[] = []
    const queued = new Set((await rows<{ player_id: string }>(ctx.db, "SELECT player_id FROM queue_entries WHERE session_id = ? AND state <> 'left'", sid)).map(r => r.player_id))
    const left = new Map((await rows<{ id: string; player_id: string }>(ctx.db, "SELECT id, player_id FROM queue_entries WHERE session_id = ? AND state = 'left'", sid)).map(r => [r.player_id, r.id]))
    const byName = new Map((await rows<{ id: string; name_key: string }>(ctx.db, 'SELECT id, name_key FROM players WHERE club_id = ? AND archived_at IS NULL', club.id)).map(r => [r.name_key, r.id]))
    const rating = levelRating(clubSettings(club), 'beginner')
    let seq = s.queue_seq, n = 0
    const put = (pid: string) => {
      if (queued.has(pid)) return
      queued.add(pid); seq++; n++
      const was = left.get(pid)
      stmts.push(was
        ? st(ctx.db, "UPDATE queue_entries SET state = 'waiting', eligible_since = ?, queue_order = ?, bypass_count = 0, reserved_match_id = NULL WHERE id = ?", now, seq, was)
        : st(ctx.db, "INSERT INTO queue_entries (id, club_id, session_id, player_id, state, checked_in_at, eligible_since, queue_order) VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?)", newId(), club.id, sid, pid, now, now, seq),
        st(ctx.db, "INSERT INTO attendance_events (club_id, session_id, player_id, event_type, actor, created_at) VALUES (?, ?, ?, 'check_in', ?, ?)", club.id, sid, pid, ctx.actorLabel, now))
    }
    for (const x of list) {
      let pid0 = x.player_id
      if (!pid0) { const m = await memberRow(ctx.db, x.member_id); if (m) { const pl = await playerFor(ctx, club, m, 'the game'); stmts.push(...pl.stmts, st(ctx.db, 'UPDATE event_signups SET player_id = ? WHERE id = ?', pl.playerId, x.id)); pid0 = pl.playerId } }
      if (pid0) put(pid0)
      for (const g of guestNames(x, x.display_name)) {
        const k = nameKey(g)
        let pid = byName.get(k)
        if (!pid) {
          pid = newId(); byName.set(k, pid)
          stmts.push(st(ctx.db, "INSERT INTO players (id, club_id, display_name, name_key, gender, initial_rating, current_rating, created_at, updated_at) VALUES (?, ?, ?, ?, 'unspecified', ?, ?, ?, ?)", pid, club.id, g, k, rating, rating, now, now),
            st(ctx.db, "INSERT INTO rating_history (club_id, player_id, rating_before, delta, rating_after, reason, created_at) VALUES (?, ?, ?, 0, ?, 'initial', ?)", club.id, pid, rating, rating, now))
        }
        put(pid)
      }
      stmts.push(st(ctx.db, 'UPDATE event_signups SET checked_in = 1, updated_at = ? WHERE id = ?', now, x.id))
    }
    if (seq !== s.queue_seq) stmts.push(st(ctx.db, 'UPDATE sessions SET queue_seq = ?, queue_revision = queue_revision + 1 WHERE id = ?', seq, sid))
    stmts.push(audit(ctx, 'event.checkin', sid, { players: n }))
    return { stmts, result: { checked_in: n } }
  })
}

export const EVENT_OPS = { saveEvent, decideSignup, checkInSignups } satisfies Record<string, (ctx: Ctx, a: Record<string, unknown>) => Promise<unknown>>

// ---- what the club app shows ------------------------------------------------
export interface SignupView { id: string; member_id: string; name: string; photo_key: string | null; guests: number; guest_names: string[]; note: string | null; status: SignupRow['status']; paid: boolean; player_id: string | null; checked_in: boolean; at: number }
/** Pages and lists for the games a club has coming up (and the one on now). Organizers see notes and paid marks. */
export async function clubEvents(db: DB, clubId: string, sessionIds: string[], admin: boolean) {
  if (!sessionIds.length) return { events: new Map<string, EventRow>(), signups: new Map<string, SignupView[]>() }
  const q = sessionIds.map(() => '?').join(',')
  const ev = await soft(rows<EventRow>(db, `SELECT * FROM game_events WHERE club_id = ? AND session_id IN (${q})`, clubId, ...sessionIds), [])
  const su = ev.length ? await soft(rows<SignupRow & { display_name: string; photo_key: string | null }>(db,
    `SELECT e.*, m.display_name, ph.photo_key FROM event_signups e JOIN members m ON m.id = e.member_id LEFT JOIN member_photos ph ON ph.member_id = e.member_id
      WHERE e.club_id = ? AND e.session_id IN (${q}) AND e.status <> 'cancelled' ORDER BY e.created_at`, clubId, ...sessionIds), []) : []
  const signups = new Map<string, SignupView[]>()
  for (const x of su) {
    const v: SignupView = { id: x.id, member_id: x.member_id, name: x.display_name, photo_key: x.photo_key, guests: x.guests, guest_names: admin ? guestNames(x, x.display_name) : [],
      note: admin ? x.note : null, status: x.status, paid: admin ? !!x.paid : false, player_id: x.player_id, checked_in: !!x.checked_in, at: x.created_at }
    signups.set(x.session_id, [...(signups.get(x.session_id) ?? []), v])
  }
  return { events: new Map(ev.map(e => [e.session_id, e])), signups }
}

// ---- the public page ----------------------------------------------------------
interface PageRow extends EventRow { title: string; scheduled_at: number | null; planned_end: number | null; location: string | null; capacity: number | null; state: string; club_name: string; club_slug: string; club_area: string | null; default_format: string; target_points: number; competition_mode: string }
async function pageRow(db: DB, key: string) {
  if (!/^[a-z0-9]{12}$/.test(key)) throw err('PH_NOT_FOUND', 'This sign-up link does not work. Ask the organizer for a new one.')
  const p = await guard(row<PageRow>(db, `SELECT e.*, s.title, s.scheduled_at, s.planned_end, s.location, s.capacity, s.state, s.default_format, s.target_points, s.competition_mode,
      c.name AS club_name, c.slug AS club_slug, c.area AS club_area FROM game_events e JOIN sessions s ON s.id = e.session_id JOIN clubs c ON c.id = e.club_id WHERE e.share_key = ?`, key))
  if (!p) throw err('PH_NOT_FOUND', 'This sign-up link does not work. Ask the organizer for a new one.')
  return p
}

export async function eventPage(db: DB, key: string, memberId: string | null) {
  const p = await pageRow(db, key)
  const list = await rows<SignupRow & { display_name: string; photo_key: string | null }>(db,
    `SELECT e.*, m.display_name, ph.photo_key FROM event_signups e JOIN members m ON m.id = e.member_id LEFT JOIN member_photos ph ON ph.member_id = e.member_id
      WHERE e.session_id = ? AND e.status <> 'cancelled' ORDER BY e.created_at`, p.session_id)
  const pub = (x: typeof list[number]) => ({ name: x.display_name, photo_key: x.photo_key, guests: x.guests, me: x.member_id === memberId })
  const confirmed = list.filter(x => x.status === 'confirmed'), waitlist = list.filter(x => x.status === 'pending')
  const mine = memberId ? await row<SignupRow>(db, 'SELECT * FROM event_signups WHERE session_id = ? AND member_id = ?', p.session_id, memberId) : null
  const inClub = memberId ? await row<{ status: string }>(db, 'SELECT status FROM club_members WHERE club_id = ? AND member_id = ?', p.club_id, memberId) : null
  return {
    key, title: p.title, scheduled_at: p.scheduled_at, planned_end: p.planned_end, location: p.location, map_url: p.map_url, fee: p.fee, details: p.details,
    capacity: p.capacity, guests_max: p.guests_max, state: p.state, format: p.default_format, target: p.target_points, mode: p.competition_mode,
    club: { name: p.club_name, slug: p.club_slug, area: p.club_area },
    confirmed: confirmed.map(pub), confirmed_seats: confirmed.reduce((n, x) => n + seats(x), 0),
    waitlist: waitlist.map(pub), waitlist_seats: waitlist.reduce((n, x) => n + seats(x), 0),
    mine: mine && mine.status !== 'cancelled' ? { status: mine.status, guests: mine.guests, guest_names: parse<string[]>(mine.guest_names, []), note: mine.note } : null,
    in_club: inClub?.status === 'approved',
  }
}

/** Put your name down. Everyone starts on the waitlist until the organizer confirms them. */
export async function joinEvent(ctx0: (clubId: string) => Ctx, db: DB, key: string, memberId: string, a: Record<string, unknown>) {
  const p = await pageRow(db, key)
  if (p.state !== 'draft') throw err('PH_CONFLICT', p.state === 'active' ? 'This game already started. Talk to the organizer at the courts.' : 'This game is over.')
  const guests = a.guests == null ? 0 : int(a.guests, 'Guests', 0, p.guests_max)
  const names = Array.isArray(a.guest_names) ? a.guest_names.slice(0, guests).map((n, i) => {
    if (n == null || n === '') return ''
    if (typeof n !== 'string' || cleanName(n).length > 40) throw err('PH_INVALID', `Guest ${i + 1} name can be up to 40 characters.`)
    return cleanName(n)
  }) : []
  const note = optStr(a.note, 'Note', EVENT_LIMITS.note)
  const ctx = ctx0(p.club_id)
  return mutate(ctx, 'joinEvent', null, async club => {
    const x = await row<SignupRow>(db, 'SELECT * FROM event_signups WHERE session_id = ? AND member_id = ?', p.session_id, memberId)
    const now = ctx.now()
    if (x && x.status === 'confirmed') {
      if (guests !== x.guests) throw err('PH_CONFLICT', 'You are confirmed. Ask the organizer to change your guests.')
      return { stmts: [st(db, 'UPDATE event_signups SET note = ?, guest_names = ?, updated_at = ? WHERE id = ?', note, JSON.stringify(names), now, x.id)], result: { status: 'confirmed' } }
    }
    // a free game needs no payment: players are confirmed at once while spots are open, then wait on the waitlist
    let status: 'pending' | 'confirmed' = 'pending', playerId: string | null = x?.player_id ?? null
    const stmts: Stmt[] = []
    if (!p.fee && (!p.capacity || (await confirmedSeats(db, p.session_id, x?.id ?? '')) + 1 + guests <= p.capacity)) {
      status = 'confirmed'
      if (!playerId) { const m = await memberRow(db, memberId); if (!m) throw err('PH_AUTH', 'Sign in to your player account.'); const pl = await playerFor(ctx, club, m, p.title); stmts.push(...pl.stmts); playerId = pl.playerId }
    }
    if (x) return { stmts: [...stmts, st(db, "UPDATE event_signups SET status = ?, player_id = ?, paid = CASE WHEN status = 'cancelled' THEN 0 ELSE paid END, guests = ?, guest_names = ?, note = ?, created_at = CASE WHEN status = 'cancelled' THEN ? ELSE created_at END, updated_at = ? WHERE id = ?",
      status, playerId, guests, JSON.stringify(names), note, now, now, x.id)], result: { status } }
    return { stmts: [...stmts, st(db, "INSERT INTO event_signups (id, session_id, club_id, member_id, guests, guest_names, note, status, player_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      newId(), p.session_id, p.club_id, memberId, guests, JSON.stringify(names), note, status, playerId, now, now), audit(ctx, 'event.join', p.session_id, { title: p.title, guests, status })], result: { status } }
  })
}

export async function cancelEvent(ctx0: (clubId: string) => Ctx, db: DB, key: string, memberId: string) {
  const p = await pageRow(db, key)
  if (p.state !== 'draft') throw err('PH_CONFLICT', 'This game already started. Talk to the organizer.')
  const ctx = ctx0(p.club_id)
  return mutate(ctx, 'cancelEvent', null, async club => {
    const x = await row<SignupRow>(db, "SELECT * FROM event_signups WHERE session_id = ? AND member_id = ? AND status <> 'cancelled'", p.session_id, memberId)
    if (!x) return { stmts: [], result: { status: 'cancelled' } }
    const now = ctx.now()
    const stmts: Stmt[] = [st(db, "UPDATE event_signups SET status = 'cancelled', updated_at = ? WHERE id = ?", now, x.id), audit(ctx, 'event.cancel', p.session_id, { title: p.title, was: x.status })]
    // in a free game, the next people on the waitlist move up into the open spots
    if (!p.fee && x.status === 'confirmed') stmts.push(...await promote(ctx, club, p, x.id))
    return { stmts, result: { status: 'cancelled' } }
  })
}

/** Free games: confirm waitlisted players, oldest first, while their seats fit. `freed` is a sign-up that is leaving. */
export async function promote(ctx: Ctx, club: ClubRow, p: { session_id: string; capacity: number | null; title: string }, freed: string): Promise<Stmt[]> {
  const db = ctx.db, out: Stmt[] = []
  let taken = await confirmedSeats(db, p.session_id, freed)
  const waiting = await rows<SignupRow>(db, "SELECT * FROM event_signups WHERE session_id = ? AND status = 'pending' ORDER BY created_at", p.session_id)
  for (const w of waiting) {
    if (p.capacity && taken + seats(w) > p.capacity) continue
    const m = await memberRow(db, w.member_id)
    if (!m) continue
    let pid = w.player_id
    if (!pid) { const pl = await playerFor(ctx, club, m, p.title); out.push(...pl.stmts); pid = pl.playerId }
    out.push(st(db, "UPDATE event_signups SET status = 'confirmed', player_id = ?, decided_by = 'Moved up from the waitlist', updated_at = ? WHERE id = ?", pid, ctx.now(), w.id))
    taken += seats(w)
  }
  return out
}
