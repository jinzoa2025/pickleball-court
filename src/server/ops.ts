/**
 * Every change to a club. Each operation reads what it needs, decides in TypeScript (the same domain code the app shows),
 * then writes everything in one D1 batch. The batch starts with a guard on the club's write counter, so if anything else
 * changed the club in between, the whole batch rolls back and the operation runs again on fresh data. That makes club
 * changes one-at-a-time without row locks. A request_id makes retries safe: the first result is stored and replayed.
 */
import { DEFAULT_SETTINGS, FORMAT_LABEL, LEVELS, levelRating, type CompetitionMode, type Gender, type MatchFormat, type Role, type Settings, type Team } from '../domain/types'
import { bypassedIds, formatFits, pairMap, priorityOrder, propose, redrawQuartet, type HistoryMatch, type LastResult, type MatchConfig, type QueueCandidate } from '../domain/matchmaking'
import { clampRating, fixedPoints, type PointPart, type PointRules } from '../domain/elo'
import { applyPoint, finalScoreCheck, isGameComplete } from '../domain/scoring'
import { serveLost, serveOf, setServer, type Serve, type Teams } from '../domain/serve'
import { newSeed } from '../domain/rng'
import { cannotStart, cleanRule, courtRules, fitsBand, hasBand, ruleLabel, type CourtRule, type DrawnFor } from '../domain/courtRules'
import { eventArgs, eventInsert, promote, soft } from './events'
import type { DB, Stmt } from './db'
import {
  FORMATS, GENDERS, MODES, ROLES, bool, cleanName, err, idArg, int, nameKey, newAccessCode, newCheckinKey, newId, newToken, normalizeCode, oneOf,
  optStr, parse, requestId, row, rows, sha256, st, str,
} from './util'

export const ALGORITHM_VERSION = 'mm-2'
/** playerId is set when the caller signed in through a player account that this club approved. */
export interface Ctx { db: DB; clubId: string; role: Role; actor: string; actorLabel: string; now: () => number; playerId?: string | null }
export interface ClubRow { id: string; name: string; slug: string; timezone: string; public_visibility: number; settings: string; write_seq: number; created_at: number; listed: number; area: string | null; about: string | null; join_policy: string }
interface SessionRow {
  id: string; club_id: string; title: string; state: string; competition_mode: CompetitionMode; default_format: MatchFormat
  ranked_default: number; target_points: number; config: string; queue_revision: number; queue_seq: number; starts_at: number
  scheduled_at: number | null; capacity: number | null; checkin_key: string | null
}
interface QueueRow {
  id: string; player_id: string; state: string; eligible_since: number; queue_order: number; games_played: number; bypass_count: number
  total_wait_seconds: number; reserved_match_id: string | null; display_name: string; gender: Gender; current_rating: number
}
interface MatchRow {
  id: string; session_id: string; session_court_id: string; format: MatchFormat; mode: CompetitionMode; ranked: number; target_points: number
  status: string; score_a: number; score_b: number; version: number; started_at: number | null; proposal_id: string | null
}
type Plan<R> = { stmts: Stmt[]; result: R }

const RANK: Record<Role, number> = { player: 0, scorer: 1, admin: 2, owner: 3 }
export function requireRole(ctx: Ctx, min: Role) {
  if (RANK[ctx.role] < RANK[min]) throw err('PH_FORBIDDEN', `This needs ${min === 'scorer' ? 'a scorer' : min === 'admin' ? 'an admin' : 'the owner'} access code.`)
}

export function clubSettings(club: { settings: string }): Omit<Settings, 'club_id'> {
  // the invite key lives in the same JSON, but only admins ever see it
  const { invite_key: _k, news: _n, checkin_club_key: _c, dupr_ids: _d, ...rest } = parse<Partial<Settings> & { invite_key?: unknown; news?: unknown; checkin_club_key?: unknown; dupr_ids?: unknown }>(club.settings, {})
  return { ...DEFAULT_SETTINGS, ...rest }
}
/** Each player's DUPR ID, kept in the club settings JSON so it needs no new column. Only admins see it. */
export function duprIdsOf(club: { settings: string }): Record<string, string> {
  const d = parse<{ dupr_ids?: unknown }>(club.settings, {}).dupr_ids
  if (!d || typeof d !== 'object') return {}
  return Object.fromEntries(Object.entries(d as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
}
/** DUPR IDs are short codes of letters and digits, such as 0YVNWN. */
export const DUPR_ID = /^[A-Z0-9]{4,12}$/

/** Set or clear a player's DUPR ID, used for the DUPR results file. */
export async function setDuprId(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const pid = idArg(a.player_id, 'Player')
  const raw = a.dupr_id == null ? '' : String(a.dupr_id).trim().toUpperCase().replace(/\s+/g, '')
  if (raw && !DUPR_ID.test(raw)) throw err('PH_INVALID', 'A DUPR ID is 4 to 12 letters and numbers, like 0YVNWN. You can find it on the player’s DUPR profile.')
  return mutate(ctx, 'setDuprId', requestId(a.request_id), async club => {
    if (!await row(ctx.db, 'SELECT 1 FROM players WHERE id = ? AND club_id = ?', pid, club.id)) throw err('PH_NOT_FOUND', 'Player not found.')
    const taken = raw ? Object.entries(duprIdsOf(club)).find(([id, v]) => v === raw && id !== pid) : undefined
    if (taken) throw err('PH_CONFLICT', 'Another player already has this DUPR ID.')
    return {
      stmts: [raw
        ? st(ctx.db, "UPDATE clubs SET settings = json_set(coalesce(settings, '{}'), '$.dupr_ids.' || ?, ?) WHERE id = ?", pid, raw, club.id)
        : st(ctx.db, "UPDATE clubs SET settings = json_remove(coalesce(settings, '{}'), '$.dupr_ids.' || ?) WHERE id = ?", pid, club.id),
        audit(ctx, 'player.dupr', pid, { dupr_id: raw || null })],
      result: { player_id: pid, dupr_id: raw || null },
    }
  })
}

/** The secret in the club's invite link. Anyone who opens that link can see the club's games and join without waiting. */
export function inviteKeyOf(club: { settings: string }): string | null {
  const k = parse<{ invite_key?: unknown }>(club.settings, {}).invite_key
  return typeof k === 'string' && /^[a-z0-9]{12}$/.test(k) ? k : null
}
/** The secret in the club's fixed check-in QR code. It stays the same until an admin makes a new one. */
export function clubCheckinKeyOf(club: { settings: string }): string | null {
  const k = parse<{ checkin_club_key?: unknown }>(club.settings, {}).checkin_club_key
  return typeof k === 'string' && /^[a-z0-9]{12}$/.test(k) ? k : null
}
export interface Announcement { id: string; title: string; body: string; pinned: boolean; at: number; by: string; session_id?: string; event_key?: string }
const NEWS_MAX = 20
/** Club announcements live in the club's settings JSON, so they need no new table. Pinned first, then newest. */
export function newsOf(club: { settings: string }): Announcement[] {
  const n = parse<{ news?: unknown }>(club.settings, {}).news
  if (!Array.isArray(n)) return []
  return (n as Announcement[]).filter(x => x && typeof x.id === 'string' && typeof x.title === 'string')
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at)
}
/**
 * A scheduled game's note doubles as a club announcement: posting or changing it puts it at the top of club news
 * (members see the new-news badge), and cancelling the game takes it down. Pass null to take it down.
 */
export function eventNewsStmt(ctx: Ctx, club: ClubRow, sessionId: string, item: { title: string; at: number; details: string | null; key: string } | null): Stmt {
  let list = newsOf(club).filter(x => x.session_id !== sessionId)
  if (item) {
    const day = new Intl.DateTimeFormat('en-US', { timeZone: club.timezone || 'UTC', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(item.at)
    const title = `${item.title} · ${day}`.slice(0, 80)
    const body = (item.details ?? '').length > 1000 ? item.details!.slice(0, 998).trimEnd() + '…' : item.details ?? ''
    list = [{ id: newId(), title, body, pinned: false, at: ctx.now(), by: ctx.actorLabel, session_id: sessionId, event_key: item.key }, ...list]
    while (list.length > NEWS_MAX) { const i = list.map(x => x.pinned).lastIndexOf(false); list.splice(i < 0 ? list.length - 1 : i, 1) }
  }
  list = list.sort((x, y) => Number(y.pinned) - Number(x.pinned) || y.at - x.at)
  return st(ctx.db, "UPDATE clubs SET settings = json_set(settings, '$.news', json(?)) WHERE id = ?", JSON.stringify(list), club.id)
}
export function sessionCfg(club: { settings: string }, s: { config: string }): MatchConfig & { k_factor: number; min_rank_games: number } {
  return { ...clubSettings(club), ...parse<Partial<MatchConfig>>(s.config, {}) }
}

// ---- the write loop ---------------------------------------------------------
/** Actions that never change a finished ranked game, so saved star ranks stay good. Anything else, known or new, resets them. */
const RANK_SAFE = new Set(['recordScore', 'setServe', 'checkIn', 'checkOut', 'setResting', 'setStandby', 'setCourtAvailable', 'setCourtRule', 'assignMatch',
  'generateProposal', 'manualProposal', 'setPair', 'submitScore', 'rejectScore', 'setTarget', 'postAnnouncement', 'updateAnnouncement',
  'createAccessCode', 'revokeAccessCode', 'checkinLink', 'clubCheckinLink', 'inviteLink', 'renameCourt', 'addCourt', 'removePlayerPhoto',
  'setDuprId', 'saveEvent', 'editScheduled', 'decideSignup', 'checkInSignups', 'joinEvent', 'cancelEvent', 'scheduleSession', 'cancelScheduled',
  'startScheduled', 'createSession', 'cancelMatch'])
export async function mutate<R>(ctx: Ctx, op: string, reqId: string | null, fn: (club: ClubRow) => Promise<Plan<R>>): Promise<R> {
  const db = ctx.db
  for (let attempt = 0; attempt < 6; attempt++) {
    const club = await row<ClubRow>(db, 'SELECT * FROM clubs WHERE id = ?', ctx.clubId)
    if (!club) throw err('PH_NOT_FOUND', 'Club not found.')
    if (reqId) {
      const r = await row<{ operation: string; result: string }>(db, 'SELECT operation, result FROM operation_receipts WHERE club_id = ? AND request_id = ?', club.id, reqId)
      if (r) {
        if (r.operation !== op) throw err('PH_REQUEST_REUSED', 'This request id was already used for a different action.')
        return JSON.parse(r.result) as R
      }
    }
    const plan = await fn(club)
    const stmts: Stmt[] = [
      st(db, 'INSERT INTO write_guard (ok) SELECT count(*) FROM clubs WHERE id = ? AND write_seq = ?', club.id, club.write_seq),
      st(db, 'UPDATE clubs SET write_seq = write_seq + 1 WHERE id = ?', club.id),
      ...plan.stmts,
    ]
    // anything that might change ranked games makes the saved star ranks out of date
    if (!RANK_SAFE.has(op)) stmts.push(st(db, 'INSERT INTO star_cache (club_id, seq) VALUES (?, 1) ON CONFLICT(club_id) DO UPDATE SET seq = seq + 1', club.id))
    if (reqId) stmts.push(st(db, 'INSERT INTO operation_receipts (club_id, request_id, operation, result, created_at) VALUES (?, ?, ?, ?, ?)', club.id, reqId, op, JSON.stringify(plan.result ?? null), ctx.now()))
    stmts.push(st(db, 'DELETE FROM write_guard'))
    try {
      await db.batch(stmts)
      return plan.result
    } catch (e) {
      const m = String((e as Error)?.message ?? e)
      if (/ok = 1|write_guard/.test(m) || /operation_receipts/.test(m)) {
        await new Promise(r => setTimeout(r, 5 + Math.random() * 20 * (attempt + 1)))
        continue
      }
      if (/matches\.session_court_id/.test(m)) throw err('PH_CONFLICT', 'That court already has a match.')
      if (/match_players\.player_id/.test(m)) throw err('PH_CONFLICT', 'One of these players is already in a match.')
      if (/clubs\.slug/.test(m)) throw err('PH_CONFLICT', 'That club link is taken. Pick another.')
      if (/CHECK constraint/.test(m)) throw err('PH_INVALID', 'Some details are not valid.')
      throw e
    }
  }
  throw err('PH_CONFLICT', 'The club is busy right now. Try again.')
}

export const audit = (ctx: Ctx, action: string, target: string | null, details: unknown) =>
  st(ctx.db, 'INSERT INTO audit_log (club_id, actor, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)', ctx.clubId, ctx.actorLabel, action, target, JSON.stringify(details ?? {}), ctx.now())

async function getSession(ctx: Ctx, id: string, mustBeActive = true): Promise<SessionRow> {
  const s = await row<SessionRow>(ctx.db, 'SELECT * FROM sessions WHERE id = ? AND club_id = ?', id, ctx.clubId)
  if (!s) throw err('PH_NOT_FOUND', 'Session not found.')
  if (mustBeActive && s.state !== 'active') throw err('PH_CONFLICT', 'This session is closed.')
  return s
}
const queueRows = (ctx: Ctx, sessionId: string) => rows<QueueRow>(ctx.db,
  `SELECT q.id, q.player_id, q.state, q.eligible_since, q.queue_order, q.games_played, q.bypass_count, q.total_wait_seconds, q.reserved_match_id,
          p.display_name, p.gender, p.current_rating
     FROM queue_entries q JOIN players p ON p.id = q.player_id WHERE q.session_id = ? AND q.club_id = ?`, sessionId, ctx.clubId)
const toCand = (q: QueueRow): QueueCandidate => ({ id: q.player_id, name: q.display_name, gender: q.gender, rating: q.current_rating,
  eligible_since: q.eligible_since, games_played: q.games_played, queue_order: q.queue_order, bypass_count: q.bypass_count })

async function recentHistory(ctx: Ctx, limit = 400): Promise<HistoryMatch[]> {
  const ms = await rows<{ id: string; ended_at: number }>(ctx.db,
    `SELECT id, ended_at FROM matches WHERE club_id = ? AND status = 'completed' ORDER BY ended_at DESC LIMIT ?`, ctx.clubId, limit)
  if (!ms.length) return []
  const mp = await rows<{ match_id: string; player_id: string; team: Team }>(ctx.db,
    `SELECT match_id, player_id, team FROM match_players WHERE match_id IN (SELECT id FROM matches WHERE club_id = ? AND status = 'completed' ORDER BY ended_at DESC LIMIT ?)`, ctx.clubId, limit)
  const by = new Map<string, HistoryMatch>(ms.map(m => [m.id, { id: m.id, ended_at: m.ended_at, players: [] }]))
  for (const p of mp) by.get(p.match_id)?.players.push({ player_id: p.player_id, team: p.team })
  return [...by.values()]
}
const bumpQueue = (ctx: Ctx, sessionId: string) => [
  st(ctx.db, 'UPDATE sessions SET queue_revision = queue_revision + 1 WHERE id = ?', sessionId),
]

// ---- club, codes, settings --------------------------------------------------
export async function createClub(db: DB, now: number, a: { name: unknown; slug: unknown; timezone?: unknown; owner_label?: unknown }) {
  const name = str(a.name, 'Club name', 2, 80)
  const slug = typeof a.slug === 'string' ? a.slug.trim().toLowerCase() : ''
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)) throw err('PH_INVALID', 'Club link must be 3 to 48 lowercase letters, digits or dashes.')
  const tz = typeof a.timezone === 'string' && a.timezone ? a.timezone : 'Asia/Manila'
  try { new Intl.DateTimeFormat('en', { timeZone: tz }) } catch { throw err('PH_INVALID', 'Unknown time zone.') }
  const label = optStr(a.owner_label, 'Owner name', 60) ?? 'Owner'
  const clubId = newId(), codeId = newId(), code = newAccessCode()
  const stmts = [
    st(db, 'INSERT INTO clubs (id, name, slug, timezone, settings, created_at) VALUES (?, ?, ?, ?, ?, ?)', clubId, name, slug, tz, '{}', now),
    st(db, 'INSERT INTO access_codes (id, club_id, label, role, code_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)', codeId, clubId, label, 'owner', await sha256(normalizeCode(code)), now),
    ...[1, 2].map(i => st(db, 'INSERT INTO courts (id, club_id, name, display_order) VALUES (?, ?, ?, ?)', newId(), clubId, `Court ${i}`, i)),
    st(db, 'INSERT INTO audit_log (club_id, actor, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)', clubId, label, 'club.create', clubId, JSON.stringify({ name, slug }), now),
  ]
  try { await db.batch(stmts) } catch (e) {
    if (/clubs\.slug/.test(String((e as Error).message))) throw err('PH_CONFLICT', 'That club link is taken. Pick another.')
    throw e
  }
  return { club_id: clubId, slug, owner_code: code }
}

export async function updateClub(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  return mutate(ctx, 'updateClub', null, async club => {
    const name = a.name === undefined ? club.name : str(a.name, 'Club name', 2, 80)
    let tz = club.timezone
    if (a.timezone !== undefined) { tz = String(a.timezone); try { new Intl.DateTimeFormat('en', { timeZone: tz }) } catch { throw err('PH_INVALID', 'Unknown time zone.') } }
    const pub = a.public_visibility === undefined ? club.public_visibility : bool(a.public_visibility, 'Public board') ? 1 : 0
    const listed = a.listed === undefined ? club.listed : bool(a.listed, 'Club search') ? 1 : 0
    const area = a.area === undefined ? club.area : optStr(a.area, 'Area', 80)
    const about = a.about === undefined ? club.about : optStr(a.about, 'About', 400)
    const join_policy = a.join_policy === undefined ? club.join_policy : oneOf(a.join_policy, 'Joining', ['request', 'open'] as const)
    return { stmts: [st(ctx.db, 'UPDATE clubs SET name = ?, timezone = ?, public_visibility = ?, listed = ?, area = ?, about = ?, join_policy = ? WHERE id = ?', name, tz, pub, listed, area, about, join_policy, club.id),
      audit(ctx, 'club.update', club.id, { name, timezone: tz, public_visibility: !!pub, listed: !!listed, area, join_policy })],
      result: { name, timezone: tz, public_visibility: !!pub, listed: !!listed, area, about, join_policy } }
  })
}

const SETTING_LIMITS: Record<string, [number, number, boolean]> = {
  skill_weight: [0, 10, false], partner_weight: [0, 500, false], opponent_weight: [0, 500, false], competitive_skill_weight: [0, 10, false],
  repeat_window: [0, 100, true], near_best_tolerance: [0, 500, false], competitive_tolerance: [0, 500, false], max_bypasses: [0, 10, true],
  lookahead: [0, 6, true], skip_weight: [0, 500, false], min_rank_games: [0, 100, true], k_factor: [1, 100, true], default_target: [11, 21, true],
  rating_beginner: [100, 3500, true], rating_novice: [100, 3500, true], rating_intermediate: [100, 3500, true], rating_advanced: [100, 3500, true],
  player_scoring: [0, 1, true], chat_on: [0, 1, true], checkin_fixed: [0, 1, true],
  pts_win: [1, 50, true], pts_loss: [0, 50, true], pts_upset: [0, 50, true], pts_big_win: [0, 50, true], pts_tough_loss: [0, 50, true], pts_close_loss: [0, 50, true],
  upset_gap: [10, 1000, true], big_win_by: [2, 21, true],
}
export async function updateSettings(ctx: Ctx, a: { settings?: unknown }) {
  requireRole(ctx, 'admin')
  if (!a.settings || typeof a.settings !== 'object') throw err('PH_INVALID', 'Send the settings to change.')
  return mutate(ctx, 'updateSettings', null, async club => {
    const cur = clubSettings(club) as unknown as Record<string, number>
    const next: Record<string, number> = { ...cur }
    for (const [k, v] of Object.entries(a.settings as Record<string, unknown>)) {
      const lim = SETTING_LIMITS[k]
      if (!lim) throw err('PH_INVALID', `Unknown setting ${k}.`)
      if (typeof v !== 'number' || !Number.isFinite(v) || v < lim[0] || v > lim[1] || (lim[2] && !Number.isInteger(v))) throw err('PH_INVALID', `${k} must be ${lim[2] ? 'a whole number ' : ''}from ${lim[0]} to ${lim[1]}.`)
      if (k === 'default_target' && ![11, 15, 21].includes(v)) throw err('PH_INVALID', 'Default target must be 11, 15 or 21.')
      next[k] = v
    }
    const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => cur[k] !== v))
    // keep what else lives in the same JSON: the invite key and the announcements
    const raw = parse<Record<string, unknown>>(club.settings, {})
    return { stmts: [st(ctx.db, 'UPDATE clubs SET settings = ? WHERE id = ?', JSON.stringify({ ...raw, ...next }), club.id), audit(ctx, 'settings.update', club.id, changed)], result: next }
  })
}

export async function createAccessCode(ctx: Ctx, a: { label?: unknown; role?: unknown }) {
  requireRole(ctx, 'admin')
  const label = str(a.label, 'Name', 1, 60)
  const role = oneOf(a.role, 'Role', ROLES)
  if (RANK[role] >= RANK.admin && ctx.role !== 'owner') throw err('PH_FORBIDDEN', 'Only the owner can create admin or owner codes.')
  const code = newAccessCode(), hash = await sha256(normalizeCode(code)), id = newId()
  return mutate(ctx, 'createAccessCode', null, async () => ({
    stmts: [st(ctx.db, 'INSERT INTO access_codes (id, club_id, label, role, code_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, ctx.clubId, label, role, hash, ctx.actor, ctx.now()),
      audit(ctx, 'code.create', id, { label, role })],
    result: { id, label, role, code },
  }))
}
export async function revokeAccessCode(ctx: Ctx, a: { id?: unknown }) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Code')
  return mutate(ctx, 'revokeAccessCode', null, async () => {
    const c = await row<{ role: Role; label: string; revoked_at: number | null }>(ctx.db, 'SELECT role, label, revoked_at FROM access_codes WHERE id = ? AND club_id = ?', id, ctx.clubId)
    if (!c) throw err('PH_NOT_FOUND', 'Access code not found.')
    if (RANK[c.role] >= RANK.admin && ctx.role !== 'owner') throw err('PH_FORBIDDEN', 'Only the owner can turn off admin or owner codes.')
    if (id === ctx.actor) throw err('PH_CONFLICT', 'You cannot turn off the code you are signed in with.')
    const owner = await row<{ username: string }>(ctx.db, "SELECT m.username FROM club_members cm JOIN members m ON m.id = cm.member_id WHERE cm.access_code_id = ? AND cm.status = 'approved'", id)
    if (owner) throw err('PH_CONFLICT', `This code belongs to @${owner.username}'s app account. To take them out, use Remove in Players with the app.`)
    if (c.role === 'owner') {
      const n = await row<{ n: number }>(ctx.db, "SELECT count(*) n FROM access_codes WHERE club_id = ? AND role = 'owner' AND revoked_at IS NULL", ctx.clubId)
      if ((n?.n ?? 0) <= 1) throw err('PH_CONFLICT', 'The club needs at least one owner code.')
    }
    return { stmts: [st(ctx.db, 'UPDATE access_codes SET revoked_at = ? WHERE id = ?', ctx.now(), id),
      st(ctx.db, 'DELETE FROM auth_sessions WHERE code_id = ?', id), audit(ctx, 'code.revoke', id, { label: c.label, role: c.role })], result: { id } }
  })
}

// ---- players ----------------------------------------------------------------
export async function registerPlayer(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const display_name = str(a.display_name, 'Name', 1, 40)
  const gender = oneOf(a.gender ?? 'unspecified', 'Gender', GENDERS)
  const email = RANK[ctx.role] >= RANK.admin ? optStr(a.email, 'Email', 120) : null
  const phone = RANK[ctx.role] >= RANK.admin ? optStr(a.phone, 'Phone', 40) : null
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err('PH_INVALID', 'Email looks wrong.')
  return mutate(ctx, 'registerPlayer', requestId(a.request_id), async club => {
    const s = clubSettings(club)
    const rating = a.rating != null ? int(a.rating, 'Starting rating', 100, 3500)
      : levelRating(s, a.level === undefined ? 'beginner' : oneOf(a.level, 'Level', LEVELS))
    const dup = await row(ctx.db, 'SELECT id FROM players WHERE club_id = ? AND name_key = ? AND archived_at IS NULL', club.id, nameKey(display_name))
    if (dup && a.confirm_duplicate !== true) throw err('PH_DUPLICATE_NAME', `A player named ${display_name} already exists. Add anyway?`)
    const id = newId(), now = ctx.now()
    return {
      stmts: [
        st(ctx.db, 'INSERT INTO players (id, club_id, display_name, name_key, gender, initial_rating, current_rating, email, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          id, club.id, display_name, nameKey(display_name), gender, rating, rating, email, phone, now, now),
        st(ctx.db, "INSERT INTO rating_history (club_id, player_id, rating_before, delta, rating_after, reason, created_at) VALUES (?, ?, ?, 0, ?, 'initial', ?)", club.id, id, rating, rating, now),
        audit(ctx, 'player.create', id, { display_name, gender, rating }),
      ],
      result: { id, display_name, gender, current_rating: rating },
    }
  })
}

/** Adds many players at once from a pasted list. Names already in the club are skipped, so pasting the same list twice adds nobody twice. */
export async function addPlayers(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  if (!Array.isArray(a.players) || a.players.length === 0) throw err('PH_INVALID', 'Paste at least one name.')
  if (a.players.length > 200) throw err('PH_INVALID', 'Add up to 200 players at a time.')
  const level = a.level === undefined ? 'beginner' : oneOf(a.level, 'Level', LEVELS)
  const list = a.players.map((p, i) => {
    const o = (p ?? {}) as Record<string, unknown>
    return { display_name: str(o.display_name, `Name ${i + 1}`, 1, 40), gender: oneOf(o.gender ?? 'unspecified', 'Gender', GENDERS) }
  })
  return mutate(ctx, 'addPlayers', requestId(a.request_id), async club => {
    const s = clubSettings(club)
    const rating = levelRating(s, level)
    const have = new Set((await rows<{ name_key: string }>(ctx.db, 'SELECT name_key FROM players WHERE club_id = ? AND archived_at IS NULL', club.id)).map(r => r.name_key))
    const added: string[] = [], skipped: string[] = [], stmts: Stmt[] = []
    const now = ctx.now()
    for (const p of list) {
      const k = nameKey(p.display_name)
      if (have.has(k)) { skipped.push(p.display_name); continue }
      have.add(k)
      const id = newId()
      stmts.push(
        st(ctx.db, 'INSERT INTO players (id, club_id, display_name, name_key, gender, initial_rating, current_rating, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          id, club.id, p.display_name, k, p.gender, rating, rating, now, now),
        st(ctx.db, "INSERT INTO rating_history (club_id, player_id, rating_before, delta, rating_after, reason, created_at) VALUES (?, ?, ?, 0, ?, 'initial', ?)", club.id, id, rating, rating, now),
      )
      added.push(p.display_name)
    }
    if (added.length) stmts.push(audit(ctx, 'player.bulk_add', null, { count: added.length, level }))
    return { stmts, result: { added, skipped } }
  })
}

export async function updatePlayer(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Player')
  return mutate(ctx, 'updatePlayer', null, async club => {
    const p = await row<{ display_name: string; gender: Gender; email: string | null; phone: string | null }>(ctx.db, 'SELECT * FROM players WHERE id = ? AND club_id = ?', id, club.id)
    if (!p) throw err('PH_NOT_FOUND', 'Player not found.')
    const display_name = a.display_name === undefined ? p.display_name : str(a.display_name, 'Name', 1, 40)
    const gender = a.gender === undefined ? p.gender : oneOf(a.gender, 'Gender', GENDERS)
    if (gender !== p.gender) {
      const live = await row(ctx.db, 'SELECT 1 FROM match_players WHERE player_id = ? AND active = 1', id)
      if (live) throw err('PH_CONFLICT', 'Change gender after this player’s current match.')
    }
    const email = a.email === undefined ? p.email : optStr(a.email, 'Email', 120)
    const phone = a.phone === undefined ? p.phone : optStr(a.phone, 'Phone', 40)
    if (nameKey(display_name) !== nameKey(p.display_name) && a.confirm_duplicate !== true) {
      const dup = await row(ctx.db, 'SELECT id FROM players WHERE club_id = ? AND name_key = ? AND archived_at IS NULL AND id <> ?', club.id, nameKey(display_name), id)
      if (dup) throw err('PH_DUPLICATE_NAME', `A player named ${display_name} already exists. Save anyway?`)
    }
    return {
      stmts: [st(ctx.db, 'UPDATE players SET display_name = ?, name_key = ?, gender = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?', display_name, nameKey(display_name), gender, email, phone, ctx.now(), id),
        // a gender change can make an open proposal break its format, so open proposals go stale
        st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE club_id = ? AND status = 'open'", club.id),
        audit(ctx, 'player.update', id, { display_name, gender })],
      result: { id, display_name, gender },
    }
  })
}

export async function adjustRating(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.player_id, 'Player'), rating = int(a.rating, 'Rating', 100, 3500), reason = str(a.reason, 'Reason', 3, 200)
  return mutate(ctx, 'adjustRating', null, async club => {
    const p = await row<{ current_rating: number; display_name: string }>(ctx.db, 'SELECT current_rating, display_name FROM players WHERE id = ? AND club_id = ?', id, club.id)
    if (!p) throw err('PH_NOT_FOUND', 'Player not found.')
    if (await row(ctx.db, 'SELECT 1 FROM match_players WHERE player_id = ? AND active = 1', id)) throw err('PH_CONFLICT', 'Adjust the rating after this player’s current match.')
    const now = ctx.now()
    return {
      stmts: [st(ctx.db, 'UPDATE players SET current_rating = ?, updated_at = ? WHERE id = ?', rating, now, id),
        st(ctx.db, "INSERT INTO rating_history (club_id, player_id, rating_before, delta, rating_after, reason, note, created_at) VALUES (?, ?, ?, ?, ?, 'admin_adjustment', ?, ?)", club.id, id, p.current_rating, rating - p.current_rating, rating, reason, now),
        audit(ctx, 'rating.adjust', id, { from: p.current_rating, to: rating, reason })],
      result: { id, rating },
    }
  })
}

/** The words the admin's button sends, so a stray call can never wipe a club. */
export const START_FRESH_CONFIRM = 'START FRESH'

/**
 * Start fresh: every player goes back to their starting rating, and every game, score and
 * rating change in the club is cleared. Players, check-ins, photos, members and announcements stay.
 * Anyone on a court goes back to the queue.
 */
export async function startFresh(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  if (a.confirm !== START_FRESH_CONFIRM) throw err('PH_INVALID', 'Please confirm before starting fresh.')
  return mutate(ctx, 'startFresh', null, async club => {
    const n = await row<{ games: number; changed: number }>(ctx.db,
      'SELECT (SELECT COUNT(*) FROM matches WHERE club_id = ?) AS games, (SELECT COUNT(*) FROM players WHERE club_id = ? AND current_rating <> initial_rating) AS changed',
      club.id, club.id)
    const now = ctx.now()
    const id = club.id
    return {
      stmts: [
        st(ctx.db, 'DELETE FROM score_events WHERE club_id = ?', id),
        st(ctx.db, 'DELETE FROM match_players WHERE club_id = ?', id),
        st(ctx.db, 'DELETE FROM matches WHERE club_id = ?', id),
        st(ctx.db, 'DELETE FROM match_proposals WHERE club_id = ?', id),
        st(ctx.db, "DELETE FROM rating_history WHERE club_id = ? AND reason <> 'initial'", id),
        st(ctx.db, 'UPDATE players SET current_rating = initial_rating, updated_at = ? WHERE club_id = ? AND current_rating <> initial_rating', now, id),
        st(ctx.db, "UPDATE queue_entries SET state = CASE WHEN state IN ('reserved', 'playing') THEN 'waiting' ELSE state END, eligible_since = CASE WHEN state IN ('reserved', 'playing') THEN ? ELSE eligible_since END, games_played = 0, bypass_count = 0, total_wait_seconds = 0, reserved_match_id = NULL WHERE club_id = ?", now, id),
        st(ctx.db, 'UPDATE sessions SET queue_revision = queue_revision + 1 WHERE club_id = ?', id),
        audit(ctx, 'club.start_fresh', id, { games: n?.games ?? 0, ratings_reset: n?.changed ?? 0 }),
      ],
      result: { games_cleared: n?.games ?? 0, ratings_reset: n?.changed ?? 0 },
    }
  })
}

/** Takes a player off every live game's list. Refuses while they are on court. */
async function checkOutAll(ctx: Ctx, clubId: string, pid: string) {
  const qs = await rows<{ id: string; state: string; session_id: string }>(ctx.db,
    "SELECT q.id, q.state, q.session_id FROM queue_entries q JOIN sessions s ON s.id = q.session_id WHERE q.player_id = ? AND s.state = 'active' AND q.state <> 'left'", pid)
  if (qs.some(q => q.state === 'reserved' || q.state === 'playing')) throw err('PH_CONFLICT', 'This player is on court. Finish or cancel that game first.')
  return qs.flatMap(q => [st(ctx.db, "UPDATE queue_entries SET state = 'left' WHERE id = ?", q.id), ...bumpQueue(ctx, q.session_id),
    st(ctx.db, "INSERT INTO attendance_events (club_id, session_id, player_id, event_type, actor, created_at) VALUES (?, ?, ?, 'check_out', ?, ?)", clubId, q.session_id, pid, ctx.actorLabel, ctx.now())])
}

/** The app account linked to a player leaves the club: it is signed out and its code is turned off. */
export async function accountLeaves(ctx: Ctx, clubId: string, pid: string) {
  const link = await row<{ id: string; access_code_id: string | null }>(ctx.db, "SELECT id, access_code_id FROM club_members WHERE club_id = ? AND player_id = ? AND status = 'approved'", clubId, pid)
  if (!link) return []
  return [st(ctx.db, "UPDATE club_members SET status = 'left', decided_at = ?, decided_by = ? WHERE id = ?", ctx.now(), ctx.actorLabel, link.id),
    ...(link.access_code_id ? [st(ctx.db, 'UPDATE access_codes SET revoked_at = coalesce(revoked_at, ?) WHERE id = ?', ctx.now(), link.access_code_id),
      st(ctx.db, 'DELETE FROM auth_sessions WHERE code_id = ?', link.access_code_id)] : [])]
}

export async function archivePlayer(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Player'), archived = bool(a.archived, 'Archived')
  return mutate(ctx, 'archivePlayer', null, async club => {
    const p = await row<{ id: string }>(ctx.db, 'SELECT id FROM players WHERE id = ? AND club_id = ?', id, club.id)
    if (!p) throw err('PH_NOT_FOUND', 'Player not found.')
    const extra = archived ? [...await checkOutAll(ctx, club.id, id), ...await accountLeaves(ctx, club.id, id)] : []
    return { stmts: [...extra, st(ctx.db, 'UPDATE players SET archived_at = ?, updated_at = ? WHERE id = ? AND club_id = ?', archived ? ctx.now() : null, ctx.now(), id, club.id),
      audit(ctx, archived ? 'player.archive' : 'player.restore', id, {})], result: { id, archived } }
  })
}

/** Remove (or bring back) several players in one go, the same way a single Remove does. */
export async function archivePlayers(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  if (!Array.isArray(a.ids) || !a.ids.length) throw err('PH_INVALID', 'Pick at least one player.')
  if (a.ids.length > 200) throw err('PH_INVALID', 'Pick at most 200 players at a time.')
  const ids = [...new Set(a.ids.map(x => idArg(x, 'Player')))], archived = bool(a.archived, 'Archived')
  return mutate(ctx, 'archivePlayers', null, async club => {
    const ps = await rows<{ id: string; display_name: string }>(ctx.db, `SELECT id, display_name FROM players WHERE club_id = ? AND id IN (${ids.map(() => '?').join(',')})`, club.id, ...ids)
    if (ps.length !== ids.length) throw err('PH_NOT_FOUND', 'One of those players is not in this club.')
    const stmts: Stmt[] = []
    for (const p of ps) {
      if (archived) {
        try { stmts.push(...await checkOutAll(ctx, club.id, p.id)) } catch { throw err('PH_CONFLICT', `${p.display_name} is on court. Finish or cancel that game first.`) }
        stmts.push(...await accountLeaves(ctx, club.id, p.id))
      }
      stmts.push(st(ctx.db, 'UPDATE players SET archived_at = ?, updated_at = ? WHERE id = ? AND club_id = ?', archived ? ctx.now() : null, ctx.now(), p.id, club.id))
    }
    stmts.push(audit(ctx, archived ? 'player.archive_many' : 'player.restore_many', ids[0], { count: ps.length, names: ps.map(p => p.display_name).slice(0, 50) }))
    return { stmts, result: { count: ps.length, archived } }
  })
}

/**
 * The same person is in the roster twice. Their games and rating history move onto the player we keep,
 * the other entry is archived, and only one app account stays linked. The other account leaves the club.
 */
export async function mergePlayers(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const keep = idArg(a.keep, 'Player'), drop = idArg(a.remove, 'Player')
  if (keep === drop) throw err('PH_INVALID', 'Pick two different players.')
  const picked = a.account == null ? null : idArg(a.account, 'Account')
  return mutate(ctx, 'mergePlayers', null, async club => {
    // the Admin screen sends the club membership id; older callers sent the account id itself
    const link = picked ? await row<{ member_id: string }>(ctx.db, 'SELECT member_id FROM club_members WHERE id = ? AND club_id = ?', picked, club.id) : null
    const account = link?.member_id ?? picked
    type P = { id: string; display_name: string; member_id: string | null; archived_at: number | null }
    const ps = await rows<P>(ctx.db, 'SELECT id, display_name, member_id, archived_at FROM players WHERE club_id = ? AND id IN (?, ?)', club.id, keep, drop)
    const k = ps.find(p => p.id === keep), d = ps.find(p => p.id === drop)
    if (!k || !d) throw err('PH_NOT_FOUND', 'Player not found.')
    if (k.archived_at) throw err('PH_CONFLICT', `${k.display_name} is archived. Restore them first.`)
    if (await row(ctx.db, 'SELECT 1 FROM match_players WHERE player_id IN (?, ?) AND active = 1', keep, drop)) throw err('PH_CONFLICT', 'One of them is on court. Finish or cancel that game first.')
    if (await row(ctx.db, 'SELECT 1 FROM match_players x JOIN match_players y ON y.match_id = x.match_id WHERE x.player_id = ? AND y.player_id = ?', keep, drop))
      throw err('PH_CONFLICT', 'These two played in the same game, so they are different people.')
    const accounts = [k.member_id, d.member_id].filter((x): x is string => !!x)
    const stay = account ?? k.member_id ?? d.member_id
    if (stay && !accounts.includes(stay)) throw err('PH_INVALID', 'That account is not linked to either player.')
    const leave = accounts.filter(x => x !== stay)
    const now = ctx.now()
    const stmts: Stmt[] = [
      st(ctx.db, 'UPDATE match_players SET player_id = ? WHERE player_id = ?', keep, drop),
      st(ctx.db, "UPDATE rating_history SET player_id = ? WHERE player_id = ? AND reason <> 'initial'", keep, drop),
      st(ctx.db, "DELETE FROM rating_history WHERE player_id = ? AND reason = 'initial'", drop),
      st(ctx.db, 'UPDATE attendance_events SET player_id = ? WHERE player_id = ?', keep, drop),
      // a session where both were checked in keeps the entry of the player we keep
      st(ctx.db, 'UPDATE queue_entries SET player_id = ? WHERE player_id = ? AND session_id NOT IN (SELECT session_id FROM queue_entries WHERE player_id = ?)', keep, drop, keep),
      st(ctx.db, 'DELETE FROM queue_entries WHERE player_id = ?', drop),
      st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE club_id = ? AND status = 'open'", club.id),
      // kudos follow the player we keep; one the same giver gave both on the same day counts once
      st(ctx.db, 'UPDATE OR IGNORE kudos SET to_player = ? WHERE club_id = ? AND to_player = ?', keep, club.id, drop),
      st(ctx.db, 'UPDATE OR IGNORE kudos SET from_key = ? WHERE club_id = ? AND from_key = ?', keep, club.id, drop),
      st(ctx.db, 'DELETE FROM kudos WHERE club_id = ? AND (to_player = ? OR from_key = ? OR (to_player = ? AND from_key = ?))', club.id, drop, drop, keep, keep),
      st(ctx.db, 'UPDATE players SET member_id = NULL, archived_at = coalesce(archived_at, ?), updated_at = ? WHERE id = ?', now, now, drop),
      st(ctx.db, 'UPDATE players SET member_id = ?, updated_at = ? WHERE id = ?', stay, now, keep),
    ]
    if (stay) stmts.push(st(ctx.db, 'UPDATE club_members SET player_id = ? WHERE club_id = ? AND member_id = ?', keep, club.id, stay))
    for (const m of leave) {
      const link = await row<{ id: string; access_code_id: string | null }>(ctx.db, 'SELECT id, access_code_id FROM club_members WHERE club_id = ? AND member_id = ?', club.id, m)
      if (!link) continue
      stmts.push(st(ctx.db, "UPDATE club_members SET status = 'left', player_id = NULL, decided_at = ? WHERE id = ?", now, link.id))
      if (link.access_code_id) stmts.push(st(ctx.db, 'UPDATE access_codes SET revoked_at = coalesce(revoked_at, ?) WHERE id = ?', now, link.access_code_id),
        st(ctx.db, 'DELETE FROM auth_sessions WHERE code_id = ?', link.access_code_id))
    }
    stmts.push(st(ctx.db, 'UPDATE sessions SET queue_revision = queue_revision + 1 WHERE club_id = ? AND state = \'active\'', club.id),
      audit(ctx, 'player.merge', keep, { kept: k.display_name, removed: drop, account: stay, accounts_out: leave }))
    return { stmts, result: { id: keep, removed: drop, account: stay, accounts_out: leave.length } }
  })
}

/** Admin removes a player's profile photo, for example one that is not suitable. It goes from every club they are in. */
export async function removePlayerPhoto(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Player')
  return mutate(ctx, 'removePlayerPhoto', null, async club => {
    const p = await row<{ member_id: string | null }>(ctx.db, 'SELECT member_id FROM players WHERE id = ? AND club_id = ?', id, club.id)
    if (!p) throw err('PH_NOT_FOUND', 'Player not found.')
    if (!p.member_id) return { stmts: [], result: { id, removed: false } }
    return { stmts: [
      st(ctx.db, 'DELETE FROM member_photos WHERE member_id = ?', p.member_id),
      st(ctx.db, "UPDATE clubs SET write_seq = write_seq + 1 WHERE id <> ? AND id IN (SELECT club_id FROM club_members WHERE member_id = ? AND status = 'approved')", club.id, p.member_id),
      audit(ctx, 'player.photo_remove', id, {})], result: { id, removed: true } }
  })
}

/** Admin posts a note every member sees on the Play screen, like a schedule change or a reminder. */
export async function postAnnouncement(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const title = str(a.title, 'Title', 1, 80), body = optStr(a.body, 'Message', 1000) ?? '', pinned = a.pinned === undefined ? false : bool(a.pinned, 'Pinned')
  return mutate(ctx, 'postAnnouncement', null, async club => {
    const item: Announcement = { id: newId(), title, body, pinned, at: ctx.now(), by: ctx.actorLabel }
    let list = [item, ...newsOf(club)]
    // keep the list short: drop the oldest notes that are not pinned
    while (list.length > NEWS_MAX) { const i = list.map(x => x.pinned).lastIndexOf(false); list.splice(i < 0 ? list.length - 1 : i, 1) }
    list = list.sort((x, y) => Number(y.pinned) - Number(x.pinned) || y.at - x.at)
    return { stmts: [st(ctx.db, "UPDATE clubs SET settings = json_set(settings, '$.news', json(?)) WHERE id = ?", JSON.stringify(list), club.id), audit(ctx, 'news.post', item.id, { title })], result: item }
  })
}
export async function updateAnnouncement(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Announcement'), remove = a.remove === undefined ? false : bool(a.remove, 'Remove')
  return mutate(ctx, 'updateAnnouncement', null, async club => {
    const list = newsOf(club)
    const i = list.findIndex(x => x.id === id)
    if (i < 0) throw err('PH_NOT_FOUND', 'That announcement is gone.')
    if (remove) list.splice(i, 1)
    else list[i] = { ...list[i], pinned: a.pinned === undefined ? list[i].pinned : bool(a.pinned, 'Pinned') }
    return { stmts: [st(ctx.db, "UPDATE clubs SET settings = json_set(settings, '$.news', json(?)) WHERE id = ?", JSON.stringify(list), club.id), audit(ctx, remove ? 'news.remove' : 'news.pin', id, {})], result: { id, removed: remove } }
  })
}

// ---- sessions and courts ----------------------------------------------------
export async function createSession(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const title = str(a.title ?? 'Open play', 'Title', 1, 80), courtCount = int(a.court_count ?? 2, 'Courts', 1, 12)
  const mode = oneOf(a.mode ?? 'balanced', 'Mode', MODES), format = oneOf(a.format ?? 'open', 'Format', FORMATS)
  const ranked = a.ranked === undefined ? true : bool(a.ranked, 'Ranked')
  const winners = a.winners === undefined ? false : bool(a.winners, 'Winners vs winners')
  return mutate(ctx, 'createSession', requestId(a.request_id), async club => {
    if (await row(ctx.db, "SELECT 1 FROM sessions WHERE club_id = ? AND state = 'active'", club.id)) throw err('PH_CONFLICT', 'Close the current session before starting a new one.')
    const s = clubSettings(club)
    const target = a.target === undefined ? s.default_target : int(a.target, 'Target', 11, 21)
    if (![11, 15, 21].includes(target)) throw err('PH_INVALID', 'Play to 11, 15 or 21.')
    const id = newId(), now = ctx.now()
    const stmts: Stmt[] = [st(ctx.db, 'INSERT INTO sessions (id, club_id, title, starts_at, state, competition_mode, default_format, ranked_default, target_points, config, checkin_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, club.id, title, now, 'active', mode, format, ranked ? 1 : 0, target, JSON.stringify({ ...sessionConfig(s), ...(winners ? { winners: true } : {}) }), newCheckinKey(), now)]
    stmts.push(...await courtStmts(ctx, club, id, courtCount))
    stmts.push(audit(ctx, 'session.create', id, { title, courtCount, mode, format, ranked, target, winners }))
    return { stmts, result: { id } }
  })
}

const sessionConfig = (s: ReturnType<typeof clubSettings>) => ({ skill_weight: s.skill_weight, partner_weight: s.partner_weight, opponent_weight: s.opponent_weight, competitive_skill_weight: s.competitive_skill_weight,
  repeat_window: s.repeat_window, near_best_tolerance: s.near_best_tolerance, competitive_tolerance: s.competitive_tolerance, max_bypasses: s.max_bypasses,
  lookahead: s.lookahead, skip_weight: s.skip_weight, k_factor: s.k_factor, min_rank_games: s.min_rank_games })

/** Courts for a session that is starting, making new club courts if it needs more than the club has. */
async function courtStmts(ctx: Ctx, club: ClubRow, sessionId: string, courtCount: number): Promise<Stmt[]> {
  const courts = await rows<{ id: string }>(ctx.db, 'SELECT id FROM courts WHERE club_id = ? AND active = 1 ORDER BY display_order, name', club.id)
  const stmts: Stmt[] = []
  for (let i = courts.length; i < courtCount; i++) {
    const cid = newId(); courts.push({ id: cid })
    stmts.push(st(ctx.db, 'INSERT INTO courts (id, club_id, name, display_order) VALUES (?, ?, ?, ?)', cid, club.id, `Court ${i + 1}`, i + 1))
  }
  courts.slice(0, courtCount).forEach((c, i) => stmts.push(st(ctx.db, 'INSERT INTO session_courts (id, club_id, session_id, court_id, display_order) VALUES (?, ?, ?, ?, ?)', newId(), club.id, sessionId, c.id, i + 1)))
  return stmts
}

// ---- scheduled games --------------------------------------------------------
const DAY_MS = 864e5
function when(v: unknown, field: string, now: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  if (typeof n !== 'number' || !Number.isFinite(n)) throw err('PH_INVALID', `${field} is missing.`)
  if (n < now - 3_600_000 || n > now + 366 * DAY_MS) throw err('PH_INVALID', `${field} must be within the next year.`)
  return Math.round(n)
}

/** A game on a date: players see it and say they are coming. An organizer starts it on the day. */
export async function scheduleSession(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const now = ctx.now()
  const title = str(a.title ?? 'Open play', 'Title', 1, 80), at = when(a.scheduled_at, 'Start time', now)
  const end = a.planned_end == null || a.planned_end === '' ? null : when(a.planned_end, 'End time', now)
  if (end != null && end <= at) throw err('PH_INVALID', 'The end time must be after the start time.')
  const location = optStr(a.location, 'Place', 120)
  const capacity = a.capacity == null || a.capacity === '' ? null : int(a.capacity, 'Spots', 4, 300)
  const courtCount = int(a.court_count ?? 2, 'Courts', 1, 12)
  const mode = oneOf(a.mode ?? 'balanced', 'Mode', MODES), format = oneOf(a.format ?? 'open', 'Format', FORMATS)
  const ranked = a.ranked === undefined ? true : bool(a.ranked, 'Ranked')
  const ev = eventArgs(a), announce = a.announce === true
  return mutate(ctx, 'scheduleSession', requestId(a.request_id), async club => {
    const n = await row<{ n: number }>(ctx.db, "SELECT count(*) n FROM sessions WHERE club_id = ? AND state = 'draft' AND scheduled_at > ?", club.id, now)
    if ((n?.n ?? 0) >= 60) throw err('PH_INVALID', 'A club can have up to 60 upcoming games.')
    const s = clubSettings(club)
    const target = a.target === undefined ? s.default_target : int(a.target, 'Target', 11, 21)
    if (![11, 15, 21].includes(target)) throw err('PH_INVALID', 'Play to 11, 15 or 21.')
    const id = newId(), key = newCheckinKey()
    const config = { ...sessionConfig(s), court_count: courtCount }
    return {
      stmts: [st(ctx.db, `INSERT INTO sessions (id, club_id, title, starts_at, state, competition_mode, default_format, ranked_default, target_points, config, scheduled_at, planned_end, location, capacity, created_at)
          VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, club.id, title, at, mode, format, ranked ? 1 : 0, target, JSON.stringify(config), at, end, location, capacity, now),
        // every new game gets a sign-up page; its link is shared from the game card
        eventInsert(ctx.db, id, club.id, ev, now, key),
        ...(announce ? [eventNewsStmt(ctx, club, id, { title, at, details: ev.details, key })] : []),
        audit(ctx, 'session.schedule', id, { title, scheduled_at: at, location, capacity, fee: ev.fee })],
      result: { id, share_key: key },
    }
  })
}

/** Change a game on the calendar before it starts: name, time, place, spots, courts and how teams are made. */
export async function editScheduled(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.session_id, 'Game'), now = ctx.now()
  const title = str(a.title ?? 'Open play', 'Title', 1, 80), at = when(a.scheduled_at, 'Start time', now)
  const end = a.planned_end == null || a.planned_end === '' ? null : when(a.planned_end, 'End time', now)
  if (end != null && end <= at) throw err('PH_INVALID', 'The end time must be after the start time.')
  const location = optStr(a.location, 'Place', 120)
  const capacity = a.capacity == null || a.capacity === '' ? null : int(a.capacity, 'Spots', 4, 300)
  const courtCount = int(a.court_count ?? 2, 'Courts', 1, 12)
  const mode = oneOf(a.mode ?? 'balanced', 'Mode', MODES), format = oneOf(a.format ?? 'open', 'Format', FORMATS)
  return mutate(ctx, 'editScheduled', null, async club => {
    const s = await row<SessionRow & { capacity: number | null; scheduled_at: number | null; location: string | null }>(ctx.db, 'SELECT * FROM sessions WHERE id = ? AND club_id = ?', id, club.id)
    if (!s) throw err('PH_NOT_FOUND', 'Game not found.')
    if (s.state !== 'draft') throw err('PH_CONFLICT', 'This game already started. Change it from the live session instead.')
    const config = { ...parse<Record<string, unknown>>(s.config, {}), court_count: courtCount }
    const stmts: Stmt[] = [st(ctx.db, 'UPDATE sessions SET title = ?, scheduled_at = ?, starts_at = ?, planned_end = ?, location = ?, capacity = ?, competition_mode = ?, default_format = ?, config = ? WHERE id = ?',
      title, at, at, end, location, capacity, mode, format, JSON.stringify(config), id)]
    // a free game with more room lets waiting players move up by themselves
    const ev = await soft(row<{ fee: number; details: string | null; share_key: string }>(ctx.db, 'SELECT fee, details, share_key FROM game_events WHERE session_id = ?', id), null)
    const more = capacity == null ? s.capacity != null : s.capacity != null && capacity > s.capacity
    if (ev && !ev.fee && more) stmts.push(...await promote(ctx, club, { session_id: id, capacity, title }, ''))
    // its announcement in club news names the day, so it follows the new name and time
    if (ev && newsOf(club).some(x => x.session_id === id)) stmts.push(eventNewsStmt(ctx, club, id, { title, at, details: ev.details, key: ev.share_key }))
    stmts.push(audit(ctx, 'session.edit', id, { title, scheduled_at: at, location, capacity, courts: courtCount }))
    return { stmts, result: { id } }
  })
}

export async function cancelScheduled(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.session_id, 'Game')
  return mutate(ctx, 'cancelScheduled', null, async club => {
    const s = await row<{ state: string; title: string }>(ctx.db, 'SELECT state, title FROM sessions WHERE id = ? AND club_id = ?', id, club.id)
    if (!s) throw err('PH_NOT_FOUND', 'Game not found.')
    if (s.state !== 'draft') throw err('PH_CONFLICT', 'This game already started.')
    const hasEvents = !!(await soft(row(ctx.db, 'SELECT 1 FROM game_events LIMIT 1'), null)) || !!(await soft(row(ctx.db, 'SELECT 1 FROM event_signups LIMIT 1'), null))
    return { stmts: [st(ctx.db, 'DELETE FROM session_rsvps WHERE session_id = ?', id),
      ...(hasEvents ? [st(ctx.db, 'DELETE FROM event_signups WHERE session_id = ?', id), st(ctx.db, 'DELETE FROM game_events WHERE session_id = ?', id)] : []),
      ...(newsOf(club).some(x => x.session_id === id) ? [eventNewsStmt(ctx, club, id, null)] : []),
      st(ctx.db, 'DELETE FROM sessions WHERE id = ?', id), audit(ctx, 'session.unschedule', id, { title: s.title })], result: { id } }
  })
}

export async function startScheduled(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.session_id, 'Game')
  return mutate(ctx, 'startScheduled', requestId(a.request_id), async club => {
    const s = await row<SessionRow>(ctx.db, 'SELECT * FROM sessions WHERE id = ? AND club_id = ?', id, club.id)
    if (!s) throw err('PH_NOT_FOUND', 'Game not found.')
    if (s.state !== 'draft') throw err('PH_CONFLICT', 'This game already started.')
    if (await row(ctx.db, "SELECT 1 FROM sessions WHERE club_id = ? AND state = 'active'", club.id)) throw err('PH_CONFLICT', 'Close the current session before starting a new one.')
    const now = ctx.now()
    const cfg = parse<Record<string, number>>(s.config, {})
    const courtCount = Math.min(12, Math.max(1, Number(cfg.court_count) || 2))
    return {
      stmts: [st(ctx.db, "UPDATE sessions SET state = 'active', starts_at = ?, checkin_key = ? WHERE id = ?", now, newCheckinKey(), id),
        ...await courtStmts(ctx, club, id, courtCount), audit(ctx, 'session.start', id, { title: s.title })],
      result: { id },
    }
  })
}

/** The club's invite link for group chats. A new one stops the old link from working. */
export async function inviteLink(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const renew = a.renew === true
  return mutate(ctx, 'inviteLink', null, async club => {
    const cur = inviteKeyOf(club)
    if (cur && !renew) return { stmts: [], result: { key: cur } }
    const key = newCheckinKey()
    return { stmts: [st(ctx.db, "UPDATE clubs SET settings = json_set(settings, '$.invite_key', ?) WHERE id = ?", key, club.id), audit(ctx, cur ? 'invite.renew' : 'invite.create', club.id, {})], result: { key } }
  })
}

/** The secret in the check-in QR code. Staff show it at the courts; a new one stops old photos of the code from working. */
export async function checkinLink(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.session_id, 'Session'), renew = a.renew === true
  return mutate(ctx, 'checkinLink', null, async () => {
    const s = await getSession(ctx, id)
    // older sessions kept a 32 character code; swap it for a short one so the QR code is less dense
    if (s.checkin_key && s.checkin_key.length <= 12 && !renew) return { stmts: [], result: { key: s.checkin_key } }
    const key = newCheckinKey()
    return { stmts: [st(ctx.db, 'UPDATE sessions SET checkin_key = ? WHERE id = ?', key, id), audit(ctx, 'checkin.renew', id, {})], result: { key } }
  })
}

/** The club's fixed check-in QR code. It checks players into whichever session is on, so it can be printed once.
 *  Scorers can show it; only admins can make a new one, because a new one stops every printed copy. */
export async function clubCheckinLink(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const renew = a.renew === true
  if (renew) requireRole(ctx, 'admin')
  return mutate(ctx, 'clubCheckinLink', null, async club => {
    const cur = clubCheckinKeyOf(club)
    if (cur && !renew) return { stmts: [], result: { key: cur } }
    const key = newCheckinKey()
    return { stmts: [st(ctx.db, "UPDATE clubs SET settings = json_set(settings, '$.checkin_club_key', ?) WHERE id = ?", key, club.id), audit(ctx, cur ? 'checkin.club.renew' : 'checkin.club.create', club.id, {})], result: { key } }
  })
}

// ---- player accounts in a club ----------------------------------------------
export interface MemberRow { id: string; display_name: string; gender: string; level: string }
export const playerGender = (g: string): Gender => (g === 'male' || g === 'female' ? g : 'unspecified')

export async function approveStmts(ctx: Ctx, club: ClubRow, m: MemberRow, linkId: string, existingPlayer: string | null) {
  const s = clubSettings(club), now = ctx.now(), stmts: Stmt[] = []
  let playerId: string | null = null, label = m.display_name
  const p = existingPlayer ? await row<{ member_id: string | null; archived_at: number | null; display_name: string }>(ctx.db,
    'SELECT member_id, archived_at, display_name FROM players WHERE id = ? AND club_id = ?', existingPlayer, club.id) : null
  if (p) {
    // the player the account picked as "this is me", or its own player from before it left
    if (p.member_id && p.member_id !== m.id) throw err('PH_CONFLICT', `${p.display_name} is already linked to another account. Say no to this request, and ask them to join as new.`)
    if (!p.member_id && p.archived_at) throw err('PH_CONFLICT', `${p.display_name} was removed from the club. Say no to this request, and ask them to join as new.`)
    playerId = existingPlayer!; label = p.display_name
    stmts.push(st(ctx.db, 'UPDATE players SET member_id = ?, archived_at = NULL, updated_at = ? WHERE id = ?', m.id, now, playerId))
  } else {
    playerId = newId()
    // every new player starts as a Beginner, whatever level their account once picked. Admins can change it later.
    const rating = levelRating(s, 'beginner')
    stmts.push(st(ctx.db, 'INSERT INTO players (id, club_id, display_name, name_key, gender, initial_rating, current_rating, member_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      playerId, club.id, m.display_name, nameKey(m.display_name), playerGender(m.gender), rating, rating, m.id, now, now),
      st(ctx.db, "INSERT INTO rating_history (club_id, player_id, rating_before, delta, rating_after, reason, created_at) VALUES (?, ?, ?, 0, ?, 'initial', ?)", club.id, playerId, rating, rating, now))
  }
  const codeId = newId()
  stmts.push(st(ctx.db, "INSERT INTO access_codes (id, club_id, label, role, code_hash, created_by, created_at) VALUES (?, ?, ?, 'player', ?, ?, ?)", codeId, club.id, label, await sha256('member:' + newToken()), ctx.actor, now),
    st(ctx.db, "UPDATE club_members SET status = 'approved', player_id = ?, access_code_id = ?, decided_at = ?, decided_by = ? WHERE id = ?", playerId, codeId, now, ctx.actorLabel, linkId),
    audit(ctx, 'member.approve', linkId, label === m.display_name ? { name: m.display_name } : { name: m.display_name, player: label }))
  return { stmts, playerId, codeId }
}

export interface LinkRow { id: string; status: string; player_id: string | null; access_code_id: string | null; revoked_at: number | null }
export const linkOf = (ctx: Ctx, memberId: string) => row<LinkRow>(ctx.db,
  'SELECT cm.id, cm.status, cm.player_id, cm.access_code_id, ac.revoked_at FROM club_members cm LEFT JOIN access_codes ac ON ac.id = cm.access_code_id WHERE cm.club_id = ? AND cm.member_id = ?', ctx.clubId, memberId)

/**
 * A player account asks to join, or joins at once when the club is open or the player scanned the club's check-in code.
 * `claim` is a player the club added by hand that this person says is them. Only an admin's yes links it,
 * so a request with a claim always waits, even in an open club.
 */
export async function joinClub(ctx: Ctx, m: MemberRow, opts: { message?: unknown; atCourts?: boolean; claim?: string | null; claimNow?: boolean }) {
  const message = optStr(opts.message, 'Message', 300)
  return mutate(ctx, 'joinClub', null, async club => {
    const link = await linkOf(ctx, m.id)
    if (link?.status === 'approved' && !link.revoked_at) return { stmts: [], result: { status: 'approved', player_id: link.player_id, access_code_id: link.access_code_id } }
    // the account's own player from before (it left and came back), never one it only asked for
    const own = link?.player_id ? await row<{ member_id: string | null; display_name: string }>(ctx.db, 'SELECT member_id, display_name FROM players WHERE id = ? AND club_id = ?', link.player_id, club.id) : null
    const ownPlayer = own?.member_id === m.id ? link!.player_id : null
    if (opts.atCourts && link?.status === 'pending' && link.player_id && !ownPlayer)
      throw err('PH_FORBIDDEN', `You asked to join as ${own?.display_name ?? 'a player'}. Ask the organizer to say yes in Admin first.`)
    if (link?.status === 'pending' && !opts.atCourts && club.join_policy !== 'open' && opts.claim === undefined) return { stmts: [], result: { status: 'pending', player_id: null, access_code_id: null } }
    let claim: string | null = null
    if (opts.claim) {
      const p = await row<{ member_id: string | null; archived_at: number | null }>(ctx.db, 'SELECT member_id, archived_at FROM players WHERE id = ? AND club_id = ?', opts.claim, club.id)
      if (!p || p.archived_at || (p.member_id && p.member_id !== m.id)) throw err('PH_CONFLICT', 'That name is not free in this club. Pick another, or tap "I\'m new".')
      if (p.member_id !== m.id) claim = opts.claim
    }
    const now = ctx.now(), linkId = link?.id ?? newId(), linkPlayer = claim ?? ownPlayer
    const stmts: Stmt[] = link
      ? [st(ctx.db, "UPDATE club_members SET status = 'pending', message = ?, player_id = ?, requested_at = ?, decided_at = NULL, decided_by = NULL, invited_at = NULL WHERE id = ?", message, linkPlayer, now, linkId)]
      : [st(ctx.db, "INSERT INTO club_members (id, club_id, member_id, status, message, player_id, requested_at) VALUES (?, ?, ?, 'pending', ?, ?, ?)", linkId, club.id, m.id, message, linkPlayer, now)]
    // at the courts, a player whose name matches the account's name may be linked at once (checked by the caller)
    if (claim && opts.atCourts && opts.claimNow) {
      const ap = await approveStmts(ctx, club, m, linkId, claim)
      return { stmts: [...stmts, ...ap.stmts, audit(ctx, 'member.claim_at_courts', linkId, { name: m.display_name, player: claim })], result: { status: 'approved', player_id: ap.playerId, access_code_id: ap.codeId } }
    }
    if (!claim && (opts.atCourts || club.join_policy === 'open')) {
      const ap = await approveStmts(ctx, club, m, linkId, ownPlayer)
      return { stmts: [...stmts, ...ap.stmts], result: { status: 'approved', player_id: ap.playerId, access_code_id: ap.codeId } }
    }
    stmts.push(audit(ctx, 'member.request', linkId, { name: m.display_name }))
    return { stmts, result: { status: 'pending', player_id: null, access_code_id: null } }
  })
}

export async function leaveClub(ctx: Ctx, memberId: string) {
  return mutate(ctx, 'leaveClub', null, async () => {
    const link = await linkOf(ctx, memberId)
    if (!link) throw err('PH_NOT_FOUND', 'You are not in this club.')
    const stmts = [st(ctx.db, "UPDATE club_members SET status = 'left', decided_at = ? WHERE id = ?", ctx.now(), link.id)]
    if (link.access_code_id) stmts.push(st(ctx.db, 'UPDATE access_codes SET revoked_at = coalesce(revoked_at, ?) WHERE id = ?', ctx.now(), link.access_code_id),
      st(ctx.db, 'DELETE FROM auth_sessions WHERE code_id = ?', link.access_code_id))
    return { stmts, result: { status: 'left' } }
  })
}

export async function decideJoin(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Request'), approve = bool(a.approve, 'Approve')
  return mutate(ctx, 'decideJoin', null, async club => {
    const r = await row<LinkRow & MemberRow & { member_id: string }>(ctx.db,
      'SELECT cm.id, cm.status, cm.player_id, cm.access_code_id, cm.member_id, cm.invited_at, m.display_name, m.gender, coalesce(m.play_level, m.level) AS level FROM club_members cm JOIN members m ON m.id = cm.member_id WHERE cm.id = ? AND cm.club_id = ?', id, club.id)
    if (!r) throw err('PH_NOT_FOUND', 'Request not found.')
    if (r.status !== 'pending') throw err('PH_CONFLICT', 'This request was already answered.')
    if (approve && (r as { invited_at?: number | null }).invited_at) throw err('PH_CONFLICT', `This is your request to ${r.display_name}. It waits for them to say yes in their app.`)
    if (!approve) return { stmts: [st(ctx.db, "UPDATE club_members SET status = 'declined', decided_at = ?, decided_by = ? WHERE id = ?", ctx.now(), ctx.actorLabel, id), audit(ctx, 'member.decline', id, { name: r.display_name })], result: { id, status: 'declined' as string, player_id: null as string | null } }
    const ap = await approveStmts(ctx, club, { id: r.member_id, display_name: r.display_name, gender: r.gender, level: r.level }, id, r.player_id)
    return { stmts: ap.stmts, result: { id, status: 'approved' as string, player_id: ap.playerId as string | null } }
  })
}

export async function removeMember(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Member'), dropPlayer = a.remove_player === true
  return mutate(ctx, 'removeMember', null, async club => {
    const r = await row<{ status: string; player_id: string | null; access_code_id: string | null; display_name: string }>(ctx.db,
      'SELECT cm.status, cm.player_id, cm.access_code_id, m.display_name FROM club_members cm JOIN members m ON m.id = cm.member_id WHERE cm.id = ? AND cm.club_id = ?', id, club.id)
    if (!r) throw err('PH_NOT_FOUND', 'Member not found.')
    const stmts: Stmt[] = [st(ctx.db, "UPDATE club_members SET status = 'left', decided_at = ?, decided_by = ? WHERE id = ?", ctx.now(), ctx.actorLabel, id)]
    if (r.access_code_id) stmts.push(st(ctx.db, 'UPDATE access_codes SET revoked_at = coalesce(revoked_at, ?) WHERE id = ?', ctx.now(), r.access_code_id),
      st(ctx.db, 'DELETE FROM auth_sessions WHERE code_id = ?', r.access_code_id))
    if (dropPlayer && r.player_id) stmts.push(...await checkOutAll(ctx, club.id, r.player_id),
      st(ctx.db, 'UPDATE players SET archived_at = coalesce(archived_at, ?), updated_at = ? WHERE id = ? AND club_id = ?', ctx.now(), ctx.now(), r.player_id, club.id))
    stmts.push(audit(ctx, 'member.remove', id, { name: r.display_name, player_removed: dropPlayer && !!r.player_id }))
    return { stmts, result: { id, status: 'left' } }
  })
}

/** An app account whose code was turned off gets a fresh code, so it can sign in to the club again. */
export async function restoreMember(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Member')
  return mutate(ctx, 'restoreMember', null, async club => {
    const r = await row<{ status: string; player_id: string | null; revoked_at: number | null; access_code_id: string | null; display_name: string; label: string | null }>(ctx.db,
      `SELECT cm.status, cm.player_id, cm.access_code_id, ac.revoked_at, m.display_name, p.display_name AS label FROM club_members cm JOIN members m ON m.id = cm.member_id
        LEFT JOIN access_codes ac ON ac.id = cm.access_code_id LEFT JOIN players p ON p.id = cm.player_id WHERE cm.id = ? AND cm.club_id = ?`, id, club.id)
    if (!r) throw err('PH_NOT_FOUND', 'Member not found.')
    if (r.status !== 'approved') throw err('PH_CONFLICT', 'This person is not in the club now. Ask them to join again.')
    if (r.access_code_id && !r.revoked_at) return { stmts: [], result: { id } }
    const codeId = newId(), now = ctx.now()
    return { stmts: [st(ctx.db, "INSERT INTO access_codes (id, club_id, label, role, code_hash, created_by, created_at) VALUES (?, ?, ?, 'player', ?, ?, ?)", codeId, club.id, r.label ?? r.display_name, await sha256('member:' + newToken()), ctx.actor, now),
      st(ctx.db, 'UPDATE club_members SET access_code_id = ? WHERE id = ?', codeId, id),
      ...(r.player_id ? [st(ctx.db, 'UPDATE players SET archived_at = NULL, updated_at = ? WHERE id = ? AND club_id = ?', now, r.player_id, club.id)] : []),
      audit(ctx, 'member.restore', id, { name: r.display_name })], result: { id } }
  })
}

/** "I'm coming" for a scheduled game. Only approved players of the club can say it. */
export async function setRsvp(ctx: Ctx, memberId: string, sessionId: string, going: boolean) {
  return mutate(ctx, 'setRsvp', null, async club => {
    const link = await linkOf(ctx, memberId)
    if (link?.status !== 'approved' || link.revoked_at) throw err('PH_FORBIDDEN', 'Join the club to say you are coming.')
    const s = await row<{ state: string; capacity: number | null }>(ctx.db, 'SELECT state, capacity FROM sessions WHERE id = ? AND club_id = ?', sessionId, club.id)
    if (!s || s.state === 'closed') throw err('PH_NOT_FOUND', 'Game not found.')
    const mine = await row(ctx.db, 'SELECT 1 FROM session_rsvps WHERE session_id = ? AND member_id = ?', sessionId, memberId)
    if (!going) return { stmts: mine ? [st(ctx.db, 'DELETE FROM session_rsvps WHERE session_id = ? AND member_id = ?', sessionId, memberId)] : [], result: { going: false } }
    if (mine) return { stmts: [], result: { going: true } }
    if (s.capacity) {
      const n = await row<{ n: number }>(ctx.db, 'SELECT count(*) n FROM session_rsvps WHERE session_id = ?', sessionId)
      if ((n?.n ?? 0) >= s.capacity) throw err('PH_CONFLICT', 'This game is full.')
    }
    return { stmts: [st(ctx.db, 'INSERT INTO session_rsvps (session_id, member_id, club_id, created_at) VALUES (?, ?, ?, ?)', sessionId, memberId, club.id, ctx.now())], result: { going: true } }
  })
}

/** Copies a player account's name and gender to its player rows in every club, so clubs see the same person. */
export async function syncMemberToClubs(db: DB, m: MemberRow, now: number) {
  const links = await rows<{ club_id: string; player_id: string; access_code_id: string }>(db, "SELECT club_id, player_id, access_code_id FROM club_members WHERE member_id = ? AND status = 'approved' AND player_id IS NOT NULL", m.id)
  if (!links.length) return
  const stmts: Stmt[] = []
  for (const l of links) {
    stmts.push(st(db, 'UPDATE players SET display_name = ?, name_key = ?, updated_at = ? WHERE id = ? AND club_id = ?', m.display_name, nameKey(m.display_name), now, l.player_id, l.club_id),
      st(db, 'UPDATE players SET gender = ? WHERE id = ? AND gender <> ? AND NOT EXISTS (SELECT 1 FROM match_players mp WHERE mp.player_id = players.id AND mp.active = 1)', playerGender(m.gender), l.player_id, playerGender(m.gender)),
      st(db, 'UPDATE access_codes SET label = ? WHERE id = ?', m.display_name, l.access_code_id),
      st(db, "UPDATE match_proposals SET status = 'stale' WHERE club_id = ? AND status = 'open'", l.club_id),
      st(db, 'UPDATE clubs SET write_seq = write_seq + 1 WHERE id = ?', l.club_id))
  }
  await db.batch(stmts)
}

export async function updateSession(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.session_id, 'Session')
  return mutate(ctx, 'updateSession', null, async () => {
    const s = await getSession(ctx, id)
    const mode = a.mode === undefined ? s.competition_mode : oneOf(a.mode, 'Mode', MODES)
    const format = a.format === undefined ? s.default_format : oneOf(a.format, 'Format', FORMATS)
    const ranked = a.ranked === undefined ? s.ranked_default : bool(a.ranked, 'Ranked') ? 1 : 0
    const target = a.target === undefined ? s.target_points : int(a.target, 'Target', 11, 21)
    if (![11, 15, 21].includes(target)) throw err('PH_INVALID', 'Play to 11, 15 or 21.')
    const title = a.title === undefined ? s.title : str(a.title, 'Title', 1, 80)
    // winners vs winners and its "keep teams" choice live in the session config, so they need no new column
    const cfg = parse<Record<string, unknown>>(s.config, {})
    const winners = a.winners === undefined ? !!cfg.winners : bool(a.winners, 'Winners vs winners')
    const keepTeams = a.keep_teams === undefined ? cfg.winners_keep_teams !== false : bool(a.keep_teams, 'Keep teams')
    // auto draw: a court that opens gets its next game at once (see autodraw.ts)
    const autoDraw = a.auto_draw === undefined ? cfg.auto_draw === true : bool(a.auto_draw, 'Auto draw')
    const config = { ...cfg, winners, winners_keep_teams: keepTeams, auto_draw: autoDraw }
    return {
      stmts: [st(ctx.db, 'UPDATE sessions SET title = ?, competition_mode = ?, default_format = ?, ranked_default = ?, target_points = ?, config = ? WHERE id = ?', title, mode, format, ranked, target, JSON.stringify(config), id),
        st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE session_id = ? AND status = 'open'", id), ...bumpQueue(ctx, id),
        audit(ctx, 'session.update', id, { mode, format, ranked: !!ranked, target, winners, keep_teams: keepTeams, auto_draw: autoDraw })],
      result: { id, mode, format, ranked: !!ranked, target, winners, keep_teams: keepTeams, auto_draw: autoDraw },
    }
  })
}

export async function addCourt(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const sid = idArg(a.session_id, 'Session')
  return mutate(ctx, 'addCourt', null, async club => {
    await getSession(ctx, sid)
    const used = await rows<{ court_id: string; display_order: number }>(ctx.db, 'SELECT court_id, display_order FROM session_courts WHERE session_id = ?', sid)
    if (used.length >= 12) throw err('PH_INVALID', 'A session can have up to 12 courts.')
    const free = await row<{ id: string }>(ctx.db, `SELECT id FROM courts WHERE club_id = ? AND active = 1 AND id NOT IN (SELECT court_id FROM session_courts WHERE session_id = ?) ORDER BY display_order LIMIT 1`, club.id, sid)
    const stmts: Stmt[] = []
    let courtId = free?.id
    if (!courtId) {
      courtId = newId()
      const n = await row<{ n: number }>(ctx.db, 'SELECT count(*) n FROM courts WHERE club_id = ?', club.id)
      stmts.push(st(ctx.db, 'INSERT INTO courts (id, club_id, name, display_order) VALUES (?, ?, ?, ?)', courtId, club.id, a.name ? str(a.name, 'Court name', 1, 30) : `Court ${(n?.n ?? 0) + 1}`, (n?.n ?? 0) + 1))
    }
    const scId = newId()
    stmts.push(st(ctx.db, 'INSERT INTO session_courts (id, club_id, session_id, court_id, display_order) VALUES (?, ?, ?, ?, ?)', scId, club.id, sid, courtId, Math.max(0, ...used.map(u => u.display_order)) + 1))
    return { stmts, result: { session_court_id: scId } }
  })
}

export async function setCourtAvailable(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.session_court_id, 'Court'), available = bool(a.available, 'Available')
  return mutate(ctx, 'setCourtAvailable', null, async club => {
    const sc = await row<{ session_id: string }>(ctx.db, 'SELECT session_id FROM session_courts WHERE id = ? AND club_id = ?', id, club.id)
    if (!sc) throw err('PH_NOT_FOUND', 'Court not found.')
    await getSession(ctx, sc.session_id)
    if (!available && await row(ctx.db, "SELECT 1 FROM matches WHERE session_court_id = ? AND status IN ('assigned', 'in_progress')", id))
      throw err('PH_CONFLICT', 'Finish or cancel the match on this court first.')
    return { stmts: [st(ctx.db, 'UPDATE session_courts SET available = ? WHERE id = ?', available ? 1 : 0, id)], result: { id, available } }
  })
}

/** Court rule: pin a court to one kind of game for this session (a format, a level band, or both). Kept in the session config.
 *  With no format and no level, the court's rule is taken off. */
export async function setCourtRule(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.session_court_id, 'Court')
  if (a.format != null) oneOf(a.format, 'Format', FORMATS)
  if (a.min != null) oneOf(a.min, 'Level', LEVELS)
  if (a.max != null) oneOf(a.max, 'Level', LEVELS)
  const rule = cleanRule({ format: a.format, min: a.min, max: a.max })
  return mutate(ctx, 'setCourtRule', requestId(a.request_id), async () => {
    const sc = await row<{ session_id: string; name: string }>(ctx.db, 'SELECT sc.session_id, c.name FROM session_courts sc JOIN courts c ON c.id = sc.court_id WHERE sc.id = ? AND sc.club_id = ?', id, ctx.clubId)
    if (!sc) throw err('PH_NOT_FOUND', 'Court not found.')
    const s = await getSession(ctx, sc.session_id)
    const cfg = parse<Record<string, unknown>>(s.config, {})
    const rules: Record<string, CourtRule> = Object.fromEntries(courtRules(cfg))
    if (rule) rules[id] = rule; else delete rules[id]
    return {
      stmts: [st(ctx.db, 'UPDATE sessions SET config = ? WHERE id = ?', JSON.stringify({ ...cfg, court_rules: rules }), s.id),
        st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE session_id = ? AND status = 'open'", s.id), ...bumpQueue(ctx, s.id),
        audit(ctx, rule ? 'court.rule' : 'court.rule_off', id, { court: sc.name, rule: rule ? ruleLabel(rule) : null })],
      result: { id, rule },
    }
  })
}

export async function renameCourt(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.court_id, 'Court'), name = str(a.name, 'Court name', 1, 30)
  return mutate(ctx, 'renameCourt', null, async club => {
    if (!await row(ctx.db, 'SELECT 1 FROM courts WHERE id = ? AND club_id = ?', id, club.id)) throw err('PH_NOT_FOUND', 'Court not found.')
    return { stmts: [st(ctx.db, 'UPDATE courts SET name = ? WHERE id = ?', name, id)], result: { id, name } }
  })
}

export async function closeSession(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.session_id, 'Session')
  return mutate(ctx, 'closeSession', null, async () => {
    await getSession(ctx, id)
    const now = ctx.now()
    return {
      stmts: [
        st(ctx.db, "UPDATE matches SET status = 'cancelled', cancel_reason = 'Session closed', ended_at = ? WHERE session_id = ? AND status IN ('assigned', 'in_progress')", now, id),
        st(ctx.db, 'UPDATE match_players SET active = 0 WHERE session_id = ? AND active = 1', id),
        st(ctx.db, "UPDATE queue_entries SET state = 'left', reserved_match_id = NULL WHERE session_id = ?", id),
        st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE session_id = ? AND status = 'open'", id),
        st(ctx.db, "UPDATE sessions SET state = 'closed', ends_at = ?, queue_revision = queue_revision + 1 WHERE id = ?", now, id),
        audit(ctx, 'session.close', id, {}),
      ],
      result: { id },
    }
  })
}

/** Standby is kept in the session's config, so it needs no new table. While it is on, nobody is drawn and the wait clocks stop. */
export function standbyOf(s: { config: string }): { since: number; until: number | null } | null {
  const c = parse<{ standby?: { since?: unknown; until?: unknown } }>(s.config, {}).standby
  if (!c || typeof c.since !== 'number') return null
  return { since: c.since, until: typeof c.until === 'number' ? c.until : null }
}
function notOnStandby(s: { config: string }) {
  if (standbyOf(s)) throw err('PH_CONFLICT', 'Play is on standby. Tap Start play first.')
}

/**
 * Standby before play starts, or during a break. Players can still check in and keep their place in line.
 * When play starts again, time spent on standby does not count as waiting, so the clocks pick up where they stopped.
 */
export async function setStandby(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const sid = idArg(a.session_id, 'Session'), on = bool(a.on, 'Standby')
  const until = on && a.until != null ? int(a.until, 'Start time', 0, 2 ** 53 - 1) : null
  return mutate<{ id: string; standby: boolean; until: number | null; paused_minutes: number }>(ctx, 'setStandby', requestId(a.request_id), async () => {
    const s = await getSession(ctx, sid)
    const cur = standbyOf(s), now = ctx.now()
    if (until != null && (until < now - 60_000 || until > now + 24 * 3_600_000)) throw err('PH_INVALID', 'Pick a start time within the next 24 hours.')
    const cfg = parse<Record<string, unknown>>(s.config, {})
    if (on) {
      const standby = { since: cur?.since ?? now, until }
      return {
        stmts: [st(ctx.db, 'UPDATE sessions SET config = ?, queue_revision = queue_revision + 1 WHERE id = ?', JSON.stringify({ ...cfg, standby }), sid),
          st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE session_id = ? AND status = 'open'", sid),
          audit(ctx, cur ? 'session.standby_time' : 'session.standby', sid, { until })],
        result: { id: sid, standby: true, until, paused_minutes: 0 },
      }
    }
    if (!cur) return { stmts: [], result: { id: sid, standby: false, until: null, paused_minutes: 0 } }
    const { standby: _s, ...rest } = cfg
    return {
      stmts: [
        // wait counted before standby is kept; anyone who checked in during standby starts at zero, in the order they arrived
        st(ctx.db, "UPDATE queue_entries SET eligible_since = ? - max(0, ? - eligible_since) WHERE session_id = ? AND state = 'waiting'", now, cur.since, sid),
        st(ctx.db, 'UPDATE sessions SET config = ?, queue_revision = queue_revision + 1 WHERE id = ?', JSON.stringify(rest), sid),
        audit(ctx, 'session.resume', sid, { paused_minutes: Math.round((now - cur.since) / 60_000) }),
      ],
      result: { id: sid, standby: false, until: null, paused_minutes: Math.round((now - cur.since) / 60_000) },
    }
  })
}

// ---- attendance and queue ---------------------------------------------------
/** A player signed in through their own account may act on their own queue place. */
const self = (ctx: Ctx, pid: string) => ctx.role === 'player' && !!ctx.playerId && ctx.playerId === pid

export async function checkIn(ctx: Ctx, a: Record<string, unknown>) {
  const sid = idArg(a.session_id, 'Session'), pid = idArg(a.player_id, 'Player')
  const own = self(ctx, pid)
  if (!own) requireRole(ctx, 'scorer')
  return mutate(ctx, 'checkIn', requestId(a.request_id), async club => {
    const s = await getSession(ctx, sid)
    // joining the queue yourself needs the code that staff show at the courts
    if (own && (!s.checkin_key || a.checkin_key !== s.checkin_key)) throw err('PH_FORBIDDEN', 'Scan the check-in code at the courts to join the queue.')
    const p = await row<{ archived_at: number | null }>(ctx.db, 'SELECT archived_at FROM players WHERE id = ? AND club_id = ?', pid, club.id)
    if (!p) throw err('PH_NOT_FOUND', 'Player not found.')
    if (p.archived_at) throw err('PH_CONFLICT', 'This player is archived. Restore them first.')
    const q = await row<{ id: string; state: string }>(ctx.db, 'SELECT id, state FROM queue_entries WHERE session_id = ? AND player_id = ?', sid, pid)
    const now = ctx.now(), order = s.queue_seq + 1
    if (q && q.state !== 'left') return { stmts: [], result: { player_id: pid, state: q.state } }
    const stmts = [
      q ? st(ctx.db, "UPDATE queue_entries SET state = 'waiting', eligible_since = ?, queue_order = ?, bypass_count = 0, reserved_match_id = NULL WHERE id = ?", now, order, q.id)
        : st(ctx.db, "INSERT INTO queue_entries (id, club_id, session_id, player_id, state, checked_in_at, eligible_since, queue_order) VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?)", newId(), club.id, sid, pid, now, now, order),
      st(ctx.db, 'UPDATE sessions SET queue_seq = queue_seq + 1, queue_revision = queue_revision + 1 WHERE id = ?', sid),
      st(ctx.db, "INSERT INTO attendance_events (club_id, session_id, player_id, event_type, actor, created_at) VALUES (?, ?, ?, 'check_in', ?, ?)", club.id, sid, pid, ctx.actorLabel, now),
    ]
    return { stmts, result: { player_id: pid, state: 'waiting' } }
  })
}

export async function checkOut(ctx: Ctx, a: Record<string, unknown>) {
  const sid = idArg(a.session_id, 'Session'), pid = idArg(a.player_id, 'Player')
  if (!self(ctx, pid)) requireRole(ctx, 'scorer')
  return mutate(ctx, 'checkOut', requestId(a.request_id), async club => {
    await getSession(ctx, sid)
    const q = await row<{ id: string; state: string }>(ctx.db, 'SELECT id, state FROM queue_entries WHERE session_id = ? AND player_id = ?', sid, pid)
    if (!q || q.state === 'left') return { stmts: [], result: { player_id: pid, state: 'left' } }
    if (q.state === 'reserved' || q.state === 'playing') throw err('PH_CONFLICT', 'This player is on court. Finish or cancel the match first.')
    return {
      stmts: [st(ctx.db, "UPDATE queue_entries SET state = 'left' WHERE id = ?", q.id), ...bumpQueue(ctx, sid), ...await unpairStmts(ctx, sid, pid),
        st(ctx.db, "INSERT INTO attendance_events (club_id, session_id, player_id, event_type, actor, created_at) VALUES (?, ?, ?, 'check_out', ?, ?)", club.id, sid, pid, ctx.actorLabel, ctx.now())],
      result: { player_id: pid, state: 'left' },
    }
  })
}

export async function setResting(ctx: Ctx, a: Record<string, unknown>) {
  const sid = idArg(a.session_id, 'Session'), pid = idArg(a.player_id, 'Player'), resting = bool(a.resting, 'Resting')
  if (!self(ctx, pid)) requireRole(ctx, 'scorer')
  return mutate(ctx, 'setResting', requestId(a.request_id), async club => {
    const s = await getSession(ctx, sid)
    const q = await row<{ id: string; state: string }>(ctx.db, 'SELECT id, state FROM queue_entries WHERE session_id = ? AND player_id = ?', sid, pid)
    if (!q || q.state === 'left') throw err('PH_CONFLICT', 'Check this player in first.')
    if (q.state === 'reserved' || q.state === 'playing') throw err('PH_CONFLICT', 'This player is on court right now.')
    if ((q.state === 'resting') === resting) return { stmts: [], result: { player_id: pid, state: q.state } }
    const now = ctx.now()
    const stmts = resting
      ? [st(ctx.db, "UPDATE queue_entries SET state = 'resting' WHERE id = ?", q.id), ...bumpQueue(ctx, sid)]
      // coming back from a rest joins the back of the queue
      : [st(ctx.db, "UPDATE queue_entries SET state = 'waiting', eligible_since = ?, queue_order = ?, bypass_count = 0 WHERE id = ?", now, s.queue_seq + 1, q.id),
        st(ctx.db, 'UPDATE sessions SET queue_seq = queue_seq + 1, queue_revision = queue_revision + 1 WHERE id = ?', sid)]
    stmts.push(st(ctx.db, 'INSERT INTO attendance_events (club_id, session_id, player_id, event_type, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)', club.id, sid, pid, resting ? 'rest' : 'resume', ctx.actorLabel, now))
    return { stmts, result: { player_id: pid, state: resting ? 'resting' : 'waiting' } }
  })
}

/** Pair up ends when one of the two leaves the session. */
async function unpairStmts(ctx: Ctx, sid: string, pid: string): Promise<Stmt[]> {
  const s = await getSession(ctx, sid)
  const cfg = parse<Record<string, unknown>>(s.config, {})
  const pm = pairMap(cfg.pairs)
  if (!pm.has(pid)) return []
  const pairs = [...pm.entries()].filter(([x, y]) => x < y && x !== pid && y !== pid).map(([x, y]) => [x, y])
  return [st(ctx.db, 'UPDATE sessions SET config = ? WHERE id = ?', JSON.stringify({ ...cfg, pairs }), sid),
    st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE session_id = ? AND status = 'open'", sid)]
}

/** Each waiting player's last finished game in this session: did they win, and who was their partner. */
async function lastResults(ctx: Ctx, sid: string): Promise<Map<string, LastResult>> {
  const rs = await rows<{ match_id: string; player_id: string; team: Team; winning_team: Team | null }>(ctx.db,
    `SELECT mp.match_id, mp.player_id, mp.team, m.winning_team FROM match_players mp JOIN matches m ON m.id = mp.match_id
     WHERE m.session_id = ? AND m.status = 'completed' AND mp.rating_after IS NOT NULL ORDER BY m.ended_at, m.id`, sid)
  const byMatch = new Map<string, typeof rs>()
  for (const r of rs) byMatch.set(r.match_id, [...(byMatch.get(r.match_id) ?? []), r])
  const out = new Map<string, LastResult>()
  for (const r of rs) {
    if (!r.winning_team) continue
    const mate = byMatch.get(r.match_id)!.find(x => x.team === r.team && x.player_id !== r.player_id)
    out.set(r.player_id, { won: r.team === r.winning_team, partner: mate?.player_id ?? null, match: r.match_id })
  }
  return out
}

/** Always pair: two players who always play on the same team. Kept in the session config, so it needs no new table.
 *  With player_b, pair the two (each leaves any pair they were in). Without it, take player_a out of their pair. */
export async function setPair(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const sid = idArg(a.session_id, 'Session'), pa = idArg(a.player_a, 'Player')
  const pb = a.player_b == null ? null : idArg(a.player_b, 'Player')
  if (pb === pa) throw err('PH_INVALID', 'Pick two different players.')
  return mutate(ctx, 'setPair', requestId(a.request_id), async () => {
    const s = await getSession(ctx, sid)
    const ids = pb ? [pa, pb] : [pa]
    const here = await rows<{ player_id: string; display_name: string }>(ctx.db, `SELECT q.player_id, p.display_name FROM queue_entries q JOIN players p ON p.id = q.player_id
      WHERE q.session_id = ? AND q.state <> 'left' AND q.player_id IN (${ids.map(() => '?').join(',')})`, sid, ...ids)
    if (pb && here.length !== 2) throw err('PH_INVALID', 'Both players need to be checked in to this session.')
    const cfg = parse<Record<string, unknown>>(s.config, {})
    const old = [...pairMap(cfg.pairs).entries()].filter(([x, y]) => x < y).map(([x, y]) => [x, y])
    const kept = old.filter(p => !p.some(x => ids.includes(x)))
    const pairs = pb ? [...kept, [pa, pb]] : kept
    if (!pb && kept.length === old.length) return { stmts: [], result: { pairs } }
    return {
      stmts: [st(ctx.db, 'UPDATE sessions SET config = ? WHERE id = ?', JSON.stringify({ ...cfg, pairs }), sid),
        st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE session_id = ? AND status = 'open'", sid), ...bumpQueue(ctx, sid),
        audit(ctx, pb ? 'session.pair' : 'session.unpair', sid, { players: here.map(h => h.display_name) })],
      result: { pairs },
    }
  })
}

/** Change "play to" while the session runs. New games use it. With match_id, the game on that court changes too. */
export async function setTarget(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const sid = idArg(a.session_id, 'Session'), target = int(a.target, 'Target', 11, 21)
  if (![11, 15, 21].includes(target)) throw err('PH_INVALID', 'Play to 11, 15 or 21.')
  const mid = a.match_id == null ? null : idArg(a.match_id, 'Match')
  const forSession = mid ? a.next_games !== false : true
  return mutate(ctx, 'setTarget', requestId(a.request_id), async () => {
    const s = await getSession(ctx, sid)
    const stmts: Stmt[] = []
    let version: number | null = null
    if (mid) {
      const m = await liveMatch(ctx, mid)
      if (m.session_id !== sid) throw err('PH_INVALID', 'That game is not in this session.')
      if (m.target_points !== target) {
        if (isGameComplete(m.score_a, m.score_b, target)) throw err('PH_CONFLICT', `The score ${m.score_a}–${m.score_b} already wins a game to ${target}. Pick a higher number, or save the result.`)
        version = m.version + 1
        stmts.push(st(ctx.db, 'UPDATE matches SET target_points = ?, version = ? WHERE id = ?', target, version, mid))
      }
    }
    if (forSession && s.target_points !== target) stmts.push(st(ctx.db, 'UPDATE sessions SET target_points = ? WHERE id = ?', target, sid), ...bumpQueue(ctx, sid))
    if (stmts.length) stmts.push(audit(ctx, 'session.target', mid ?? sid, { target, game: !!mid, next_games: forSession }))
    return { stmts, result: { target, match_id: mid, version, next_games: forSession } }
  })
}

// ---- matchmaking ------------------------------------------------------------
function buildExplanation(res: Extract<ReturnType<typeof propose>, { ok: true }>, cands: QueueCandidate[], mode: CompetitionMode, format: MatchFormat, seed: number, cfg: MatchConfig, bypassed: string[], now: number) {
  const by = new Map(cands.map(c => [c.id, c]))
  return {
    algorithm: ALGORITHM_VERSION, mode, format, seed, rule: res.rule, candidates: res.candidates.length, best_cost: res.best, tolerance: res.tolerance,
    weights: { skill: mode === 'competitive' ? cfg.competitive_skill_weight : mode === 'balanced' ? cfg.skill_weight : 0, partner: cfg.partner_weight, opponent: cfg.opponent_weight, window: cfg.repeat_window },
    chosen: res.chosen, all: res.all, skipped: res.skipped, bypassed,
    players: res.quartet.map(id => { const c = by.get(id)!; return { id, name: c.name, rating: c.rating, gender: c.gender, games_played: c.games_played,
      bypass_count: c.bypass_count, mandatory: c.bypass_count >= cfg.max_bypasses, waited_seconds: Math.max(0, Math.round((now - c.eligible_since) / 1000)) } }),
  }
}

/**
 * Draw the next four. With court rules in the session, the draw is made for a court: the one asked for, or else
 * the free court whose own draw takes the player who has waited longest (a court with a rule wins a tie, then
 * court order). A court's rule sets the format and keeps the draw to players in its level band.
 */
export async function generateProposal(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const sid = idArg(a.session_id, 'Session')
  const reshuffle = a.reshuffle === true
  const asked = a.session_court_id == null ? null : idArg(a.session_court_id, 'Court')
  return mutate(ctx, 'generateProposal', requestId(a.request_id), async club => {
    const s = await getSession(ctx, sid)
    notOnStandby(s)
    const cfg = sessionCfg(club, s)
    const settings = clubSettings(club)
    const rules = courtRules(parse(s.config, {}))
    const pickedFormat = a.format == null ? s.default_format : oneOf(a.format, 'Format', FORMATS)
    const seed = a.seed == null ? newSeed() : int(a.seed, 'Seed', 0, 2 ** 31 - 1)
    const q = await queueRows(ctx, sid)
    const cands = q.filter(x => x.state === 'waiting').map(toCand)
    const recent = (n: number) => rows<{ team_a: string; team_b: string; explanation: string }>(ctx.db, "SELECT team_a, team_b, explanation FROM match_proposals WHERE session_id = ? AND status IN ('open', 'superseded', 'stale') AND created_at > ? ORDER BY created_at DESC, rowid DESC LIMIT ?", sid, ctx.now() - 30 * 60_000, n)
    const lastShown = (reshuffle || a.redraw === true) ? await recent(3) : []
    let avoid: { team_a: string[]; team_b: string[] }[] | null = null
    // the two splits shown last, so three presses show all three ways to pair four players
    if (reshuffle) avoid = lastShown.slice(0, 2).map(l => ({ team_a: JSON.parse(l.team_a), team_b: JSON.parse(l.team_b) }))

    // Which courts to draw for. No rules in this session: one plain draw, as always.
    const courts = await rows<{ id: string; name: string; busy: number }>(ctx.db,
      `SELECT sc.id, c.name, EXISTS (SELECT 1 FROM matches m WHERE m.session_court_id = sc.id AND m.status IN ('assigned', 'in_progress')) busy
         FROM session_courts sc JOIN courts c ON c.id = sc.court_id WHERE sc.session_id = ? AND sc.available = 1 ORDER BY sc.display_order`, sid)
    const sameCourt = (reshuffle || a.redraw === true) && !asked ? parse<DrawnFor>(lastShown[0]?.explanation ?? '{}', {}).court_id ?? null : null
    const want = asked ?? sameCourt
    let targets: ({ id: string; name: string } | null)[]
    if (want) {
      const c = courts.find(x => x.id === want)
      if (!c) throw err(asked ? 'PH_NOT_FOUND' : 'PH_STALE', asked ? 'That court is closed or not in this session.' : 'That court is closed now. Draw again.')
      targets = [c]
    } else if (!rules.size) targets = [null]
    else {
      const free = courts.filter(c => !c.busy)
      targets = free.length ? free : courts
      if (!targets.length) targets = [null]
    }

    const results = cfg.winners && a.mix !== true && a.redraw !== true ? await lastResults(ctx, sid) : null
    const moreComing = results ? !!await row(ctx.db, "SELECT 1 FROM matches WHERE session_id = ? AND status IN ('assigned', 'in_progress')", sid) : false
    const history = await recentHistory(ctx)
    const order = new Map(priorityOrder(cands, cfg.max_bypasses).map((c, i) => [c.id, i]))
    type Try = { court: { id: string; name: string } | null; rule: CourtRule | null; format: MatchFormat; pool: QueueCandidate[]; res: Extract<ReturnType<typeof propose>, { ok: true }>; redrawn: boolean }
    const tries: Try[] = []
    const misses: { label: string; reason: string; wait: boolean }[] = []
    for (const court of targets) {
      const rule = court ? rules.get(court.id) ?? null : null
      const format = rule?.format ?? pickedFormat
      const pool = hasBand(rule) ? cands.filter(c => fitsBand(rule, settings, c.rating)) : cands
      const label = court && rule ? `${court.name} (${ruleLabel(rule)})` : court?.name ?? ''
      const fits = hasBand(rule) ? ` ${pool.length} of ${cands.length} waiting ${pool.length === 1 ? 'fits' : 'fit'} this court.` : ''
      // Re-draw names: a different four, chosen only among the players who share the same place in line
      let players = pool
      let redrawn = false
      if (a.redraw === true) {
        const r = redrawQuartet(pool, format, cfg.max_bypasses, seed, lastShown.map(l => [...JSON.parse(l.team_a), ...JSON.parse(l.team_b)]), pairMap(cfg.pairs))
        if (!r) { misses.push({ label, reason: 'These 4 are next in line, and nobody else has waited as long. To pick other people, use Change players.', wait: false }); continue }
        players = pool.filter(c => r.ids.includes(c.id))
        redrawn = true
      }
      // Winners vs winners, unless names are drawn again or the organizer mixes this one draw
      const found = propose({ players, format, mode: s.competition_mode, cfg, history, seed, avoid, results: redrawn ? null : results, moreComing })
      if (!found.ok) { misses.push({ label, reason: found.reason + fits, wait: !!found.wait }); continue }
      tries.push({ court, rule, format, pool, res: found, redrawn })
    }
    if (!tries.length) {
      const one = misses.length === 1
      const reason = one ? (misses[0].label ? `${misses[0].label}: ${misses[0].reason}` : misses[0].reason)
        : `No free court can take a game yet. ${misses.map(m => `${m.label}: ${m.reason}`).join(' ')}`
      throw err(misses.every(m => m.wait) ? 'PH_WAITING' : 'PH_UNAVAILABLE', reason)
    }
    // the court whose four take the longest waiter; a court with a rule first, then court order
    const front = (t: Try) => Math.min(...t.res.quartet.map(id => order.get(id) ?? 1e9))
    const pick = tries.reduce((b, t) => (front(t) < front(b) || (front(t) === front(b) && !!t.rule && !b.rule) ? t : b))
    const { format, pool } = pick
    const res = pick.redrawn ? { ...pick.res, rule: 'names drawn again among players with the same place in line' } : pick.res
    const now = ctx.now()
    const bypassed = bypassedIds(pool, res.quartet, format, cfg.max_bypasses)
    const explanation = {
      ...buildExplanation(pick.court && pick.rule ? { ...res, rule: `for ${pick.court.name} (${ruleLabel(pick.rule)}), ${res.rule}` } : res, pool, s.competition_mode, format, seed, cfg, bypassed, now),
      ...(pick.court ? { court_id: pick.court.id, court_name: pick.court.name } : {}),
      ...(hasBand(pick.rule) ? { court_band: { min: pick.rule!.min, max: pick.rule!.max } } : {}),
    }
    const id = newId()
    const proposal = { id, session_id: sid, format, mode: s.competition_mode, team_a: res.chosen.team_a, team_b: res.chosen.team_b, seed, explanation,
      algorithm_version: ALGORITHM_VERSION, eligibility_revision: s.queue_revision, override_reason: null, status: 'open', created_at: now, expires_at: now + 15 * 60_000 }
    return {
      stmts: [
        st(ctx.db, "UPDATE match_proposals SET status = 'superseded' WHERE session_id = ? AND status = 'open'", sid),
        st(ctx.db, 'INSERT INTO match_proposals (id, club_id, session_id, format, mode, team_a, team_b, seed, explanation, algorithm_version, eligibility_revision, status, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          id, club.id, sid, format, s.competition_mode, JSON.stringify(res.chosen.team_a), JSON.stringify(res.chosen.team_b), seed, JSON.stringify(explanation), ALGORITHM_VERSION, s.queue_revision, 'open', ctx.actorLabel, now, now + 15 * 60_000),
      ],
      result: proposal,
    }
  })
}

/** Organizer picks the teams by hand. Needs a reason, which is kept in the audit log and on the match. */
export async function manualProposal(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const sid = idArg(a.session_id, 'Session'), reason = str(a.reason, 'Reason', 3, 200)
  const ta = Array.isArray(a.team_a) ? a.team_a.map(x => idArg(x, 'Player')) : [], tb = Array.isArray(a.team_b) ? a.team_b.map(x => idArg(x, 'Player')) : []
  if (ta.length !== 2 || tb.length !== 2 || new Set([...ta, ...tb]).size !== 4) throw err('PH_INVALID', 'Pick 4 different players, 2 on each team.')
  return mutate(ctx, 'manualProposal', requestId(a.request_id), async club => {
    const s = await getSession(ctx, sid)
    notOnStandby(s)
    const cfg = sessionCfg(club, s)
    const format = a.format == null ? s.default_format : oneOf(a.format, 'Format', FORMATS)
    const q = await queueRows(ctx, sid)
    const by = new Map(q.map(x => [x.player_id, x]))
    for (const id of [...ta, ...tb]) if (by.get(id)?.state !== 'waiting') throw err('PH_INVALID', `${by.get(id)?.display_name ?? 'A player'} is not waiting in the queue.`)
    if (!formatFits(format, ta.map(i => by.get(i)!.gender), tb.map(i => by.get(i)!.gender))) throw err('PH_INVALID', `These teams don't fit ${FORMAT_LABEL[format]}.`)
    const cands = q.filter(x => x.state === 'waiting').map(toCand)
    const now = ctx.now(), id = newId()
    const bypassed = bypassedIds(cands, [...ta, ...tb], format, cfg.max_bypasses)
    const r = (ids: string[]) => ids.map(i => by.get(i)!.current_rating)
    const avgA = (r(ta)[0] + r(ta)[1]) / 2, avgB = (r(tb)[0] + r(tb)[1]) / 2
    const explanation = { algorithm: 'manual', mode: s.competition_mode, format, seed: 0, rule: 'picked by hand', reason, bypassed,
      chosen: { team_a: ta, team_b: tb, avg_a: avgA, avg_b: avgB, gap: Math.abs(avgA - avgB) },
      players: [...ta, ...tb].map(i => { const c = by.get(i)!; return { id: i, name: c.display_name, rating: c.current_rating, gender: c.gender, games_played: c.games_played, bypass_count: c.bypass_count, mandatory: false, waited_seconds: Math.round((now - c.eligible_since) / 1000) } }) }
    return {
      stmts: [
        st(ctx.db, "UPDATE match_proposals SET status = 'superseded' WHERE session_id = ? AND status = 'open'", sid),
        st(ctx.db, 'INSERT INTO match_proposals (id, club_id, session_id, format, mode, team_a, team_b, seed, explanation, algorithm_version, eligibility_revision, override_reason, status, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)',
          id, club.id, sid, format, s.competition_mode, JSON.stringify(ta), JSON.stringify(tb), JSON.stringify(explanation), 'manual', s.queue_revision, reason, 'open', ctx.actorLabel, now, now + 15 * 60_000),
        audit(ctx, 'proposal.manual', id, { team_a: ta, team_b: tb, reason, bypassed }),
      ],
      result: { id, team_a: ta, team_b: tb, explanation },
    }
  })
}

export async function assignMatch(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const pid = idArg(a.proposal_id, 'Proposal'), scId = idArg(a.session_court_id, 'Court')
  return mutate(ctx, 'assignMatch', requestId(a.request_id), async club => {
    const p = await row<{ session_id: string; format: MatchFormat; mode: CompetitionMode; team_a: string; team_b: string; status: string; expires_at: number; explanation: string; override_reason: string | null }>(
      ctx.db, 'SELECT * FROM match_proposals WHERE id = ? AND club_id = ?', pid, club.id)
    if (!p) throw err('PH_NOT_FOUND', 'Those teams were not found.')
    const now = ctx.now()
    if (p.status !== 'open' || p.expires_at < now) throw err('PH_STALE', 'These teams are out of date. Draw again.')
    const s = await getSession(ctx, p.session_id)
    notOnStandby(s)
    const cfg = sessionCfg(club, s)
    const sc = await row<{ available: number; name: string }>(ctx.db, 'SELECT sc.available, c.name FROM session_courts sc JOIN courts c ON c.id = sc.court_id WHERE sc.id = ? AND sc.session_id = ?', scId, s.id)
    if (!sc) throw err('PH_NOT_FOUND', 'Court not found in this session.')
    if (!sc.available) throw err('PH_CONFLICT', 'That court is closed.')
    if (await row(ctx.db, "SELECT 1 FROM matches WHERE session_court_id = ? AND status IN ('assigned', 'in_progress')", scId)) throw err('PH_CONFLICT', 'That court already has a match.')
    const ta: string[] = JSON.parse(p.team_a), tb: string[] = JSON.parse(p.team_b), ids = [...ta, ...tb]
    const q = await queueRows(ctx, s.id)
    const by = new Map(q.map(x => [x.player_id, x]))
    if (ids.some(i => by.get(i)?.state !== 'waiting')) throw err('PH_STALE', 'Someone in these teams is no longer waiting. Draw again.')
    if (!formatFits(p.format, ta.map(i => by.get(i)!.gender), tb.map(i => by.get(i)!.gender))) throw err('PH_STALE', 'A player’s details changed. Draw again.')
    // The court's rule: its format, and its level band
    const rule = courtRules(parse(s.config, {})).get(scId) ?? null
    const settings = clubSettings(club)
    const no = cannotStart(rule, sc.name, p.format, ids.map(i => by.get(i)!.current_rating), settings, parse<DrawnFor>(p.explanation, {}))
    if (no) throw err('PH_CONFLICT', no)
    // Still fair? Only players who were already passed over when the teams were drawn may be passed over now.
    // On a court with a level band, only players who fit the band count.
    const cands = q.filter(x => x.state === 'waiting').map(toCand).filter(c => fitsBand(rule, settings, c.rating))
    const nowBypassed = bypassedIds(cands, ids, p.format, cfg.max_bypasses)
    const allowed = new Set<string>(parse<{ bypassed?: string[] }>(p.explanation, {}).bypassed ?? [])
    if (nowBypassed.some(i => !allowed.has(i))) throw err('PH_STALE', 'Someone with a longer wait is back in the queue. Draw again.')
    const ranked = a.ranked === undefined ? !!s.ranked_default : bool(a.ranked, 'Ranked')
    const mid = newId()
    const stmts: Stmt[] = [
      st(ctx.db, 'INSERT INTO matches (id, club_id, session_id, session_court_id, proposal_id, format, mode, ranked, target_points, status, assigned_at, override_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        mid, club.id, s.id, scId, pid, p.format, p.mode, ranked ? 1 : 0, s.target_points, 'assigned', now, p.override_reason),
    ]
    for (const i of ids) {
      const e = by.get(i)!
      stmts.push(st(ctx.db, 'INSERT INTO match_players (id, club_id, match_id, session_id, player_id, team, rating_before, wait_seconds, prior_eligible_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        newId(), club.id, mid, s.id, i, ta.includes(i) ? 'A' : 'B', e.current_rating, Math.max(0, Math.round((now - e.eligible_since) / 1000)), e.eligible_since))
      stmts.push(st(ctx.db, "UPDATE queue_entries SET state = 'reserved', reserved_match_id = ?, bypass_count = 0 WHERE id = ?", mid, e.id))
    }
    for (const i of nowBypassed) stmts.push(st(ctx.db, 'UPDATE queue_entries SET bypass_count = bypass_count + 1 WHERE id = ?', by.get(i)!.id))
    stmts.push(st(ctx.db, "UPDATE match_proposals SET status = 'assigned' WHERE id = ?", pid), ...bumpQueue(ctx, s.id))
    if (p.override_reason) stmts.push(audit(ctx, 'match.assign_manual', mid, { reason: p.override_reason }))
    return { stmts, result: { id: mid, session_court_id: scId, team_a: ta, team_b: tb, ranked, version: 0, score_a: 0, score_b: 0, status: 'assigned', target_points: s.target_points } }
  })
}

async function liveMatch(ctx: Ctx, id: string) {
  const m = await row<MatchRow>(ctx.db, 'SELECT * FROM matches WHERE id = ? AND club_id = ?', id, ctx.clubId)
  if (!m) throw err('PH_NOT_FOUND', 'Match not found.')
  if (m.status !== 'assigned' && m.status !== 'in_progress') throw err('PH_CONFLICT', 'This match is already finished.')
  return m
}

const teamsOf = async (ctx: Ctx, matchId: string): Promise<Teams> => {
  const mps = await rows<{ player_id: string; team: Team }>(ctx.db, 'SELECT player_id, team FROM match_players WHERE match_id = ? AND active = 1', matchId)
  return { A: mps.filter(x => x.team === 'A').map(x => x.player_id), B: mps.filter(x => x.team === 'B').map(x => x.player_id) }
}
/** Serve state for live games is kept in the session's config, by match id, so it needs no new table. */
function serveMap(s: { config: string }): Record<string, unknown> {
  const c = parse<{ serve?: unknown }>(s.config, {}).serve
  return c && typeof c === 'object' && !Array.isArray(c) ? c as Record<string, unknown> : {}
}

/** Who serves. "lost": the serving team lost the rally (second server or side out). "set": pick the server by hand. "off"/"on": rally scoring. */
export async function setServe(ctx: Ctx, a: Record<string, unknown>) {
  const id = idArg(a.match_id, 'Match'), action = oneOf(a.action, 'Action', ['lost', 'set', 'off', 'on'] as const)
  const expected = int(a.expected_version, 'Version', 0, 1e9)
  return mutate(ctx, 'setServe', requestId(a.request_id), async club => {
    await scoreAccess(ctx, club, id)
    const m = await liveMatch(ctx, id)
    if (m.version !== expected) throw err('PH_STALE', 'The score changed on another device. It has been refreshed.')
    const s = await getSession(ctx, m.session_id)
    const teams = await teamsOf(ctx, id)
    const all = serveMap(s)
    let sv: Serve = serveOf(all[id], teams)
    if (action === 'lost') {
      if (sv.off) throw err('PH_CONFLICT', 'Serve is not tracked in this game.')
      if (isGameComplete(m.score_a, m.score_b, m.target_points)) throw err('PH_CONFLICT', 'The game is already won. Save the result or undo.')
      sv = serveLost(sv, teams, m.score_a, m.score_b)
    } else if (action === 'off' || action === 'on') sv = { ...sv, off: action === 'off' }
    else {
      const t = oneOf(a.team, 'Team', ['A', 'B'] as const), pid = idArg(a.player_id, 'Player')
      if (!teams[t].includes(pid)) throw err('PH_INVALID', 'That player is not on this team.')
      sv = setServer(sv, teams, t, pid, a.num === 1 ? 1 : 2, t === 'A' ? m.score_a : m.score_b)
    }
    const liveIds = new Set((await rows<{ id: string }>(ctx.db, "SELECT id FROM matches WHERE session_id = ? AND status IN ('assigned', 'in_progress')", s.id)).map(x => x.id))
    const kept: Record<string, unknown> = Object.fromEntries(Object.entries(all).filter(([k]) => liveIds.has(k)))
    kept[id] = sv
    const now = ctx.now(), v = m.version + 1, started = action === 'lost'
    return {
      stmts: [
        st(ctx.db, 'UPDATE sessions SET config = ? WHERE id = ?', JSON.stringify({ ...parse<Record<string, unknown>>(s.config, {}), serve: kept }), s.id),
        started ? st(ctx.db, "UPDATE matches SET version = ?, status = 'in_progress', started_at = coalesce(started_at, ?) WHERE id = ?", v, now, id)
          : st(ctx.db, 'UPDATE matches SET version = ? WHERE id = ?', v, id),
        ...(started ? [st(ctx.db, "UPDATE queue_entries SET state = 'playing' WHERE reserved_match_id = ? AND state = 'reserved'", id)] : []),
      ],
      result: { id, score_a: m.score_a, score_b: m.score_b, version: v, status: started ? 'in_progress' : m.status, serve: sv },
    }
  })
}

/** Change one player on a court before the first point. The player who comes off keeps their place in the queue. */
export async function swapPlayer(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.match_id, 'Match'), out = idArg(a.out_id, 'Player'), inn = idArg(a.in_id, 'Player')
  return mutate(ctx, 'swapPlayer', requestId(a.request_id), async club => {
    const m = await liveMatch(ctx, id)
    if (m.score_a || m.score_b) throw err('PH_CONFLICT', 'Players can only be changed before the first point.')
    const mp = await row<{ id: string; team: Team; prior_eligible_since: number }>(ctx.db, 'SELECT id, team, prior_eligible_since FROM match_players WHERE match_id = ? AND player_id = ? AND active = 1', id, out)
    if (!mp) throw err('PH_NOT_FOUND', 'That player is not in this game.')
    const q = await queueRows(ctx, m.session_id)
    const by = new Map(q.map(x => [x.player_id, x]))
    const e = by.get(inn)
    if (e?.state !== 'waiting') throw err('PH_INVALID', `${e?.display_name ?? 'That player'} is not waiting in the queue.`)
    const teams = await teamsOf(ctx, id)
    teams[mp.team] = teams[mp.team].map(x => (x === out ? inn : x))
    if (!formatFits(m.format, teams.A.map(i => by.get(i)!.gender), teams.B.map(i => by.get(i)!.gender))) throw err('PH_INVALID', `That change doesn't fit ${FORMAT_LABEL[m.format]}.`)
    const s = await getSession(ctx, m.session_id)
    const rule = courtRules(parse(s.config, {})).get(m.session_court_id) ?? null
    if (!fitsBand(rule, clubSettings(club), e.current_rating)) throw err('PH_INVALID', `${e.display_name} does not fit this court's rule (${ruleLabel(rule)}).`)
    const now = ctx.now()
    return {
      stmts: [
        st(ctx.db, 'UPDATE match_players SET player_id = ?, rating_before = ?, wait_seconds = ?, prior_eligible_since = ? WHERE id = ?',
          inn, e.current_rating, Math.max(0, Math.round((now - e.eligible_since) / 1000)), e.eligible_since, mp.id),
        st(ctx.db, "UPDATE queue_entries SET state = 'waiting', reserved_match_id = NULL, eligible_since = ? WHERE session_id = ? AND player_id = ?", mp.prior_eligible_since, m.session_id, out),
        st(ctx.db, 'UPDATE queue_entries SET state = ?, reserved_match_id = ?, bypass_count = 0 WHERE id = ?', m.status === 'in_progress' ? 'playing' : 'reserved', id, e.id),
        st(ctx.db, 'UPDATE matches SET version = version + 1 WHERE id = ?', id),
        ...bumpQueue(ctx, m.session_id),
        audit(ctx, 'match.swap', id, { out, in: inn }),
      ],
      result: { id, out_id: out, in_id: inn },
    }
  })
}

/**
 * Who may keep score on a live game. Scorers and admins always can.
 * A player can too when the club allows player scoring and the player is in this game.
 * Returns the player's team, or null for staff.
 */
async function scoreAccess(ctx: Ctx, club: ClubRow, matchId: string): Promise<Team | null> {
  if (RANK[ctx.role] >= RANK.scorer) return null
  const t = await myTeam(ctx, club, matchId)
  if (!t) throw err('PH_FORBIDDEN', 'Only the players in this game, or a scorer, can keep its score.')
  return t
}
async function myTeam(ctx: Ctx, club: ClubRow, matchId: string): Promise<Team | null> {
  if (!ctx.playerId || !clubSettings(club).player_scoring) return null
  const mp = await row<{ team: Team }>(ctx.db, 'SELECT team FROM match_players WHERE match_id = ? AND player_id = ? AND active = 1', matchId, ctx.playerId)
  return mp?.team ?? null
}

export async function recordScore(ctx: Ctx, a: Record<string, unknown>) {
  const id = idArg(a.match_id, 'Match'), team = oneOf(a.team, 'Team', ['A', 'B'] as const)
  const delta = a.delta === -1 ? -1 : a.delta === 1 ? 1 : (() => { throw err('PH_INVALID', 'Delta must be 1 or -1.') })()
  const expected = int(a.expected_version, 'Version', 0, 1e9)
  return mutate(ctx, 'recordScore', requestId(a.request_id), async club => {
    await scoreAccess(ctx, club, id)
    const m = await liveMatch(ctx, id)
    if (m.version !== expected) throw err('PH_STALE', 'The score changed on another device. It has been refreshed.')
    const r = applyPoint(m.score_a, m.score_b, m.target_points, team, delta)
    if (!r.ok) throw err('PH_CONFLICT', r.reason)
    const now = ctx.now(), v = m.version + 1
    return {
      stmts: [
        st(ctx.db, "UPDATE matches SET score_a = ?, score_b = ?, version = ?, status = 'in_progress', started_at = coalesce(started_at, ?) WHERE id = ?", r.a, r.b, v, now, id),
        st(ctx.db, "UPDATE queue_entries SET state = 'playing' WHERE reserved_match_id = ? AND state = 'reserved'", id),
        st(ctx.db, 'INSERT INTO score_events (club_id, match_id, team, delta, score_a, score_b, version, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', club.id, id, team, delta, r.a, r.b, v, ctx.actorLabel, now),
      ],
      result: { id, score_a: r.a, score_b: r.b, version: v, status: 'in_progress' },
    }
  })
}

/** A score a player sent, waiting for the other team to confirm. Kept in the session config by match id. */
export interface ScoreClaim { team: Team; by: string; name: string; score_a: number; score_b: number; version: number; at: number }
function claimsOf(s: { config: string }): Record<string, ScoreClaim> {
  const c = parse<{ claims?: unknown }>(s.config, {}).claims
  return c && typeof c === 'object' && !Array.isArray(c) ? c as Record<string, ScoreClaim> : {}
}
/** The session config with this match's claim set (or removed), dropping claims for games that are over. */
async function configWithClaim(ctx: Ctx, s: SessionRow, matchId: string, claim: ScoreClaim | null) {
  const liveIds = new Set((await rows<{ id: string }>(ctx.db, "SELECT id FROM matches WHERE session_id = ? AND status IN ('assigned', 'in_progress')", s.id)).map(x => x.id))
  const kept: Record<string, ScoreClaim> = Object.fromEntries(Object.entries(claimsOf(s)).filter(([k]) => liveIds.has(k) && k !== matchId))
  if (claim) kept[matchId] = claim
  return JSON.stringify({ ...parse<Record<string, unknown>>(s.config, {}), claims: kept })
}

/** Whether the database has the fixed points column yet (migration 0007). Remembered once it is there. */
const partsReady = new WeakSet<object>()
export async function hasParts(db: DB): Promise<boolean> {
  if (partsReady.has(db)) return true
  try { await rows(db, 'SELECT rating_parts FROM match_players LIMIT 0'); partsReady.add(db); return true } catch { return false }
}

/** Fixed points for each player of a finished ranked game, from both pairs' average ratings before it. */
export function pointsFor(mps: { player_id: string; team: Team; rating_before: number }[], winner: Team, scoreA: number, scoreB: number, rules: Partial<PointRules>) {
  const avg = (t: Team) => { const xs = mps.filter(x => x.team === t); return xs.reduce((s2, x) => s2 + x.rating_before, 0) / Math.max(1, xs.length) }
  return (x: { team: Team }): { delta: number; parts: PointPart[] } => {
    const other: Team = x.team === 'A' ? 'B' : 'A'
    const mine = x.team === 'A' ? scoreA : scoreB, theirs = x.team === 'A' ? scoreB : scoreA
    return fixedPoints(avg(x.team), avg(other), x.team === winner, mine, theirs, rules)
  }
}

/** The statements that finish a game: ratings, history, and players back in the queue. */
async function finishPlan(ctx: Ctx, club: ClubRow, m: MatchRow, s: SessionRow, how: string, extra: Record<string, unknown> = {}) {
  const id = m.id
  const winner: Team = m.score_a > m.score_b ? 'A' : 'B'
  const mps = await rows<{ id: string; player_id: string; team: Team; rating_before: number; wait_seconds: number }>(ctx.db, 'SELECT id, player_id, team, rating_before, wait_seconds FROM match_players WHERE match_id = ? AND active = 1', id)
  const cur = new Map((await rows<{ id: string; current_rating: number }>(ctx.db, `SELECT id, current_rating FROM players WHERE id IN (${mps.map(() => '?').join(',')})`, ...mps.map(x => x.player_id))).map(p => [p.id, p.current_rating]))
  const pts = pointsFor(mps, winner, m.score_a, m.score_b, clubSettings(club))
  const withParts = await hasParts(ctx.db)
  const now = ctx.now()
  const stmts: Stmt[] = [st(ctx.db, "UPDATE matches SET status = 'completed', winning_team = ?, ended_at = ?, version = version + 1 WHERE id = ?", winner, now, id)]
  const changes: { player_id: string; before: number; delta: number; after: number }[] = []
  // finished players rejoin the back of the queue: winners first, then the other team
  const order = [...mps].sort((x, y) => Number(y.team === winner) - Number(x.team === winner) || (x.player_id < y.player_id ? -1 : 1))
  order.forEach((x, i) => {
    const before = cur.get(x.player_id) ?? x.rating_before
    const p = m.ranked ? pts(x) : null
    const after = clampRating(before + (p?.delta ?? 0))
    changes.push({ player_id: x.player_id, before, delta: after - before, after })
    stmts.push(withParts
      ? st(ctx.db, 'UPDATE match_players SET rating_after = ?, rating_delta = ?, rating_parts = ?, active = 0 WHERE id = ?', after, after - before, p ? JSON.stringify(p.parts) : null, x.id)
      : st(ctx.db, 'UPDATE match_players SET rating_after = ?, rating_delta = ?, active = 0 WHERE id = ?', after, after - before, x.id))
    if (m.ranked) {
      stmts.push(st(ctx.db, 'UPDATE players SET current_rating = ?, updated_at = ? WHERE id = ?', after, now, x.player_id))
      stmts.push(st(ctx.db, "INSERT INTO rating_history (club_id, player_id, match_id, rating_before, delta, rating_after, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, 'match', ?)", club.id, x.player_id, id, before, after - before, after, now))
    }
    stmts.push(st(ctx.db, "UPDATE queue_entries SET state = CASE WHEN state = 'left' THEN 'left' ELSE 'waiting' END, eligible_since = ?, queue_order = ?, games_played = games_played + 1, total_wait_seconds = total_wait_seconds + ?, reserved_match_id = NULL WHERE session_id = ? AND player_id = ?",
      now, s.queue_seq + 1 + i, x.wait_seconds, s.id, x.player_id))
  })
  stmts.push(st(ctx.db, 'UPDATE sessions SET queue_seq = queue_seq + ?, queue_revision = queue_revision + 1, config = ? WHERE id = ?', order.length, await configWithClaim(ctx, s, id, null), s.id))
  stmts.push(audit(ctx, 'score.final', id, { how, score_a: m.score_a, score_b: m.score_b, winner, ...extra }))
  return { stmts, result: { id, winning_team: winner, score_a: m.score_a, score_b: m.score_b, ranked: !!m.ranked, changes } }
}

export async function finalizeMatch(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.match_id, 'Match'), expected = int(a.expected_version, 'Version', 0, 1e9)
  return mutate(ctx, 'finalizeMatch', requestId(a.request_id), async club => {
    const m = await liveMatch(ctx, id)
    if (m.version !== expected) throw err('PH_STALE', 'The score changed on another device. Check it and save again.')
    if (!isGameComplete(m.score_a, m.score_b, m.target_points)) throw err('PH_INVALID', `The game isn't finished. Play to ${m.target_points}, Slide 2 (win by 2).`)
    const s = await getSession(ctx, m.session_id)
    return finishPlan(ctx, club, m, s, 'saved by scorer')
  })
}

/** No scorer on a court: an organizer types the final score the players report, and the result is saved at once. */
export async function enterScore(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.match_id, 'Match'), expected = int(a.expected_version, 'Version', 0, 1e9)
  const sa = int(a.score_a, 'Team A score', 0, 99), sb = int(a.score_b, 'Team B score', 0, 99)
  return mutate(ctx, 'enterScore', requestId(a.request_id), async club => {
    const m = await liveMatch(ctx, id)
    if (m.version !== expected) throw err('PH_STALE', 'The score changed on another device. Check it and save again.')
    const ok = finalScoreCheck(sa, sb, m.target_points)
    if (!ok.ok) throw err('PH_INVALID', ok.reason)
    const s = await getSession(ctx, m.session_id)
    const now = ctx.now(), v = m.version + 1
    const plan = await finishPlan(ctx, club, { ...m, score_a: sa, score_b: sb, version: v }, s, 'score typed by organizer')
    return {
      ...plan,
      stmts: [
        st(ctx.db, "UPDATE matches SET score_a = ?, score_b = ?, version = ?, status = 'in_progress', started_at = coalesce(started_at, ?) WHERE id = ?", sa, sb, v, now, id),
        st(ctx.db, "UPDATE queue_entries SET state = 'playing' WHERE reserved_match_id = ? AND state = 'reserved'", id),
        audit(ctx, 'score.typed', id, { score_a: sa, score_b: sb, before: [m.score_a, m.score_b] }),
        ...plan.stmts,
      ],
    }
  })
}

/** A player in the game sends the final score. A player on the other team then confirms it. */
export async function submitScore(ctx: Ctx, a: Record<string, unknown>) {
  const id = idArg(a.match_id, 'Match'), expected = int(a.expected_version, 'Version', 0, 1e9)
  return mutate(ctx, 'submitScore', requestId(a.request_id), async club => {
    const team = await myTeam(ctx, club, id)
    if (!team) throw err('PH_FORBIDDEN', 'Only a player in this game can send its score.')
    const m = await liveMatch(ctx, id)
    if (m.version !== expected) throw err('PH_STALE', 'The score changed on another device. Check it and send again.')
    if (!isGameComplete(m.score_a, m.score_b, m.target_points)) throw err('PH_INVALID', `The game isn't finished. Play to ${m.target_points}, Slide 2 (win by 2).`)
    const s = await getSession(ctx, m.session_id)
    const v = m.version + 1, now = ctx.now()
    const claim: ScoreClaim = { team, by: ctx.playerId!, name: ctx.actorLabel, score_a: m.score_a, score_b: m.score_b, version: v, at: now }
    return {
      stmts: [
        st(ctx.db, 'UPDATE sessions SET config = ? WHERE id = ?', await configWithClaim(ctx, s, id, claim), s.id),
        st(ctx.db, 'UPDATE matches SET version = ? WHERE id = ?', v, id),
        audit(ctx, 'score.submit', id, { team, score_a: m.score_a, score_b: m.score_b }),
      ],
      result: { id, version: v, claim },
    }
  })
}

async function liveClaim(ctx: Ctx, id: string) {
  const m = await liveMatch(ctx, id)
  const s = await getSession(ctx, m.session_id)
  const c = claimsOf(s)[id]
  if (!c || c.version !== m.version || c.score_a !== m.score_a || c.score_b !== m.score_b) throw err('PH_STALE', 'No score is waiting to be confirmed. It may have changed.')
  return { m, s, c }
}

/** A player on the other team confirms the sent score. The game is saved and its score is locked. */
export async function confirmScore(ctx: Ctx, a: Record<string, unknown>) {
  const id = idArg(a.match_id, 'Match')
  return mutate(ctx, 'confirmScore', requestId(a.request_id), async club => {
    const staff = RANK[ctx.role] >= RANK.scorer
    const team = await myTeam(ctx, club, id)
    if (!staff && !team) throw err('PH_FORBIDDEN', 'Only a player on the other team, or a scorer, can confirm this score.')
    const { m, s, c } = await liveClaim(ctx, id)
    if (team && team === c.team && !staff) throw err('PH_FORBIDDEN', 'A player on the other team has to confirm this score.')
    return finishPlan(ctx, club, m, s, 'confirmed', { sent_by: c.name, sent_team: c.team })
  })
}

/** The other team says the sent score is wrong, or the sender takes it back. Play goes on and the score can be fixed. */
export async function rejectScore(ctx: Ctx, a: Record<string, unknown>) {
  const id = idArg(a.match_id, 'Match')
  return mutate(ctx, 'rejectScore', requestId(a.request_id), async club => {
    const staff = RANK[ctx.role] >= RANK.scorer
    const team = await myTeam(ctx, club, id)
    if (!staff && !team) throw err('PH_FORBIDDEN', 'Only the players in this game, or a scorer, can do this.')
    const { m, s, c } = await liveClaim(ctx, id)
    const v = m.version + 1
    return {
      stmts: [
        st(ctx.db, 'UPDATE sessions SET config = ? WHERE id = ?', await configWithClaim(ctx, s, id, null), s.id),
        st(ctx.db, 'UPDATE matches SET version = ? WHERE id = ?', v, id),
        audit(ctx, team && team === c.team ? 'score.withdraw' : 'score.reject', id, { sent_by: c.name, score_a: c.score_a, score_b: c.score_b }),
      ],
      result: { id, version: v },
    }
  })
}

/** Admins fix the score of a finished game. Ratings move by the difference, and the change is logged. */
export async function correctResult(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.match_id, 'Match'), reason = str(a.reason, 'Reason', 3, 200)
  const sa = int(a.score_a, 'Team A score', 0, 99), sb = int(a.score_b, 'Team B score', 0, 99)
  return mutate(ctx, 'correctResult', requestId(a.request_id), async club => {
    const m = await row<MatchRow & { winning_team: Team | null; ended_at: number }>(ctx.db, 'SELECT * FROM matches WHERE id = ? AND club_id = ?', id, ctx.clubId)
    if (!m) throw err('PH_NOT_FOUND', 'Match not found.')
    if (m.status !== 'completed') throw err('PH_CONFLICT', 'Only a finished game can be fixed here.')
    if (!isGameComplete(sa, sb, m.target_points)) throw err('PH_INVALID', `That is not a finished score. Play to ${m.target_points}, win by 2.`)
    if (sa === m.score_a && sb === m.score_b) throw err('PH_INVALID', 'That is the same score.')
    await getSession(ctx, m.session_id, false)
    const winner: Team = sa > sb ? 'A' : 'B'
    const mps = await rows<{ id: string; player_id: string; team: Team; rating_before: number; rating_delta: number | null }>(ctx.db, 'SELECT id, player_id, team, rating_before, rating_delta FROM match_players WHERE match_id = ?', id)
    const now = ctx.now()
    const stmts: Stmt[] = [st(ctx.db, 'UPDATE matches SET score_a = ?, score_b = ?, winning_team = ?, override_reason = ?, version = version + 1 WHERE id = ?', sa, sb, winner, reason, id)]
    const changes: { player_id: string; delta: number }[] = []
    if (m.ranked && mps.length) {
      const pts = pointsFor(mps, winner, sa, sb, clubSettings(club))
      const cur = new Map((await rows<{ id: string; current_rating: number }>(ctx.db, `SELECT id, current_rating FROM players WHERE id IN (${mps.map(() => '?').join(',')})`, ...mps.map(x => x.player_id))).map(p => [p.id, p.current_rating]))
      for (const x of mps) {
        const p = pts(x)
        const want = clampRating(x.rating_before + p.delta) - x.rating_before
        const fix = want - (x.rating_delta ?? 0)
        stmts.push(await hasParts(ctx.db)
          ? st(ctx.db, 'UPDATE match_players SET rating_delta = ?, rating_after = ?, rating_parts = ? WHERE id = ?', want, x.rating_before + want, JSON.stringify(p.parts), x.id)
          : st(ctx.db, 'UPDATE match_players SET rating_delta = ?, rating_after = ? WHERE id = ?', want, x.rating_before + want, x.id))
        if (!fix) continue
        const before = cur.get(x.player_id) ?? x.rating_before, after = clampRating(before + fix)
        changes.push({ player_id: x.player_id, delta: after - before })
        stmts.push(st(ctx.db, 'UPDATE players SET current_rating = ?, updated_at = ? WHERE id = ?', after, now, x.player_id))
        stmts.push(st(ctx.db, "INSERT INTO rating_history (club_id, player_id, match_id, rating_before, delta, rating_after, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?, 'admin_adjustment', ?, ?)",
          club.id, x.player_id, id, before, after - before, after, `Score fixed: ${reason}`, now))
      }
    }
    stmts.push(audit(ctx, 'score.correct', id, { before: { score_a: m.score_a, score_b: m.score_b, winner: m.winning_team }, after: { score_a: sa, score_b: sb, winner }, reason, changes }))
    return { stmts, result: { id, score_a: sa, score_b: sb, winning_team: winner, changes } }
  })
}

/** Undo a game saved by mistake: it goes back on its court with the same score, and the ratings it moved go back. */
export async function undoFinish(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.match_id, 'Match')
  return mutate(ctx, 'undoFinish', requestId(a.request_id), async () => {
    const m = await row<MatchRow & { winning_team: Team | null; ended_at: number | null }>(ctx.db, 'SELECT * FROM matches WHERE id = ? AND club_id = ?', id, ctx.clubId)
    if (!m) throw err('PH_NOT_FOUND', 'Match not found.')
    if (m.status !== 'completed') throw err('PH_CONFLICT', 'Only a finished game can be put back.')
    const s = await getSession(ctx, m.session_id, false)
    if (s.state !== 'active') throw err('PH_CONFLICT', 'This session has ended, so its games cannot go back on court. An admin can still fix the score.')
    const sc = await row<{ available: number }>(ctx.db, 'SELECT available FROM session_courts WHERE id = ? AND session_id = ?', m.session_court_id, s.id)
    if (!sc?.available) throw err('PH_CONFLICT', 'That court is closed now. Open it first.')
    if (await row(ctx.db, "SELECT 1 FROM matches WHERE session_court_id = ? AND status IN ('assigned', 'in_progress')", m.session_court_id)) throw err('PH_CONFLICT', 'That court already has a new game. Finish or cancel it first.')
    const mps = await rows<{ id: string; player_id: string; display_name: string; rating_delta: number | null; wait_seconds: number }>(ctx.db,
      'SELECT mp.id, mp.player_id, p.display_name, mp.rating_delta, mp.wait_seconds FROM match_players mp JOIN players p ON p.id = mp.player_id WHERE mp.match_id = ?', id)
    const ids = mps.map(x => x.player_id), qs = ids.map(() => '?').join(',')
    const later = await rows<{ display_name: string }>(ctx.db, `SELECT DISTINCT p.display_name FROM match_players mp JOIN matches mm ON mm.id = mp.match_id JOIN players p ON p.id = mp.player_id
      WHERE mp.player_id IN (${qs}) AND mm.id <> ? AND mm.club_id = ? AND (mm.status IN ('assigned', 'in_progress') OR (mm.status = 'completed' AND mm.ended_at > ?))`, ...ids, id, ctx.clubId, m.ended_at ?? 0)
    if (later.length) throw err('PH_CONFLICT', `${later.map(x => x.display_name).join(', ')} already played or started another game. Use Fix score instead.`)
    const q = await rows<{ player_id: string; state: string; reserved_match_id: string | null }>(ctx.db, `SELECT player_id, state, reserved_match_id FROM queue_entries WHERE session_id = ? AND player_id IN (${qs})`, s.id, ...ids)
    const gone = mps.filter(x => { const e = q.find(y => y.player_id === x.player_id); return !e || e.state === 'left' || e.reserved_match_id })
    if (gone.length) throw err('PH_CONFLICT', `${gone.map(x => x.display_name).join(', ')} left or is in another game. Use Fix score instead.`)
    const now = ctx.now(), started = m.started_at != null
    const stmts: Stmt[] = [st(ctx.db, 'UPDATE matches SET status = ?, winning_team = NULL, ended_at = NULL, version = version + 1 WHERE id = ?', started ? 'in_progress' : 'assigned', id)]
    for (const x of mps) {
      stmts.push(st(ctx.db, 'UPDATE match_players SET active = 1, rating_after = NULL, rating_delta = NULL WHERE id = ?', x.id))
      if (m.ranked && x.rating_delta) stmts.push(st(ctx.db, 'UPDATE players SET current_rating = current_rating - ?, updated_at = ? WHERE id = ?', x.rating_delta, now, x.player_id))
      stmts.push(st(ctx.db, 'UPDATE queue_entries SET state = ?, reserved_match_id = ?, games_played = max(0, games_played - 1), total_wait_seconds = max(0, total_wait_seconds - ?) WHERE session_id = ? AND player_id = ?',
        started ? 'playing' : 'reserved', id, x.wait_seconds, s.id, x.player_id))
    }
    stmts.push(st(ctx.db, 'DELETE FROM rating_history WHERE match_id = ?', id),
      st(ctx.db, "UPDATE match_proposals SET status = 'stale' WHERE session_id = ? AND status = 'open'", s.id), ...bumpQueue(ctx, s.id),
      audit(ctx, 'match.reopen', id, { score_a: m.score_a, score_b: m.score_b, winner: m.winning_team, changes: mps.map(x => ({ player_id: x.player_id, delta: -(x.rating_delta ?? 0) })) }))
    return { stmts, result: { id, status: started ? 'in_progress' : 'assigned' } }
  })
}

export async function cancelMatch(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.match_id, 'Match'), reason = str(a.reason, 'Reason', 3, 200)
  return mutate(ctx, 'cancelMatch', requestId(a.request_id), async () => {
    const m = await liveMatch(ctx, id)
    const now = ctx.now()
    return {
      stmts: [
        st(ctx.db, "UPDATE matches SET status = 'cancelled', cancel_reason = ?, ended_at = ?, version = version + 1 WHERE id = ?", reason, now, id),
        // players go back to their place in the queue, not the back
        st(ctx.db, "UPDATE queue_entries SET state = 'waiting', reserved_match_id = NULL, eligible_since = (SELECT prior_eligible_since FROM match_players mp WHERE mp.match_id = ? AND mp.player_id = queue_entries.player_id) WHERE reserved_match_id = ?", id, id),
        st(ctx.db, 'UPDATE match_players SET active = 0 WHERE match_id = ?', id),
        ...bumpQueue(ctx, m.session_id),
        audit(ctx, 'match.cancel', id, { reason, score_a: m.score_a, score_b: m.score_b }),
      ],
      result: { id, status: 'cancelled' },
    }
  })
}

export const OPS = {
  updateClub, updateSettings, createAccessCode, revokeAccessCode,
  registerPlayer, addPlayers, updatePlayer, adjustRating, startFresh, mergePlayers, archivePlayer, archivePlayers, removePlayerPhoto, postAnnouncement, updateAnnouncement,
  createSession, updateSession, addCourt, setCourtAvailable, setCourtRule, renameCourt, closeSession,
  scheduleSession, editScheduled, cancelScheduled, startScheduled, setStandby, checkinLink, clubCheckinLink, inviteLink, decideJoin, removeMember, restoreMember,
  checkIn, checkOut, setResting, setPair, setTarget, setDuprId,
  generateProposal, manualProposal, assignMatch, recordScore, setServe, swapPlayer, finalizeMatch, enterScore, submitScore, confirmScore, rejectScore, correctResult, undoFinish, cancelMatch,
} satisfies Record<string, (ctx: Ctx, a: Record<string, unknown>) => Promise<unknown>>
export type OpName = keyof typeof OPS

export { priorityOrder, cleanName }
