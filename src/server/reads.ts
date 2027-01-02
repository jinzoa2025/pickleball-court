import { recountState } from './recount'
import { clubStars } from './stars'
import { clubEvents } from './events'
import type { Ctx } from './ops'
import { clubSettings, duprIdsOf, hasParts, newsOf, requireRole } from './ops'
import type { DB, Stmt } from './db'
import { err, idArg, parse, row, rows, st } from './util'
import { STREAK_SQL, streakOf } from '../domain/streak'

const RANKED_ADMIN = (ctx: Ctx) => ctx.role === 'owner' || ctx.role === 'admin'

/**
 * Everything the app needs for one screen load: club, roster, courts and the live session.
 * All reads go to the database in one batch, so the screen costs one round trip, not fifteen.
 */
export async function clubState(ctx: Ctx, sessionId?: string | null) {
  const db = ctx.db
  const admin = RANKED_ADMIN(ctx), now = ctx.now()
  // the session to show: the one asked for, or the club's running session
  const sidSql = sessionId ? '?' : "(SELECT id FROM sessions WHERE club_id = ? AND state = 'active' ORDER BY starts_at DESC LIMIT 1)"
  const sidArg = sessionId ? idArg(sessionId, 'Session') : ctx.clubId
  const liveMatches = `SELECT id FROM matches WHERE session_id = ${sidSql} AND (status IN ('assigned', 'in_progress') OR ended_at > 0) ORDER BY assigned_at DESC LIMIT 60`
  const parts = (await hasParts(db)) ? 'rating_parts, ' : ''
  const q: Record<string, Stmt> = {
    club: st(db, 'SELECT id, name, slug, timezone, public_visibility, listed, area, about, join_policy, settings, write_seq, created_at FROM clubs WHERE id = ?', ctx.clubId),
    players: st(db, `SELECT p.id, p.display_name, p.gender, p.initial_rating, p.current_rating, p.archived_at, p.created_at, p.member_id IS NOT NULL AS has_account, ph.photo_key${admin ? ', p.email, p.phone' : ''}
      FROM players p LEFT JOIN member_photos ph ON ph.member_id = p.member_id WHERE p.club_id = ? ORDER BY p.name_key`, ctx.clubId),
    courts: st(db, 'SELECT id, name, display_order, active FROM courts WHERE club_id = ? ORDER BY display_order, name', ctx.clubId),
    sessions: st(db, "SELECT id, title, starts_at, ends_at, state, competition_mode, default_format, ranked_default, target_points, queue_revision FROM sessions WHERE club_id = ? AND state <> 'draft' ORDER BY starts_at DESC LIMIT 30", ctx.clubId),
    // games on the calendar, from 12 hours ago on, with who said they are coming
    upcoming: st(db, `SELECT id, title, scheduled_at, planned_end, location, capacity, competition_mode, default_format, ranked_default, target_points, config
      FROM sessions WHERE club_id = ? AND state = 'draft' AND scheduled_at > ? ORDER BY scheduled_at LIMIT 40`, ctx.clubId, now - 12 * 3_600_000),
    rsvps: st(db, `SELECT r.session_id, r.member_id, m.display_name, cm.player_id, ph.photo_key FROM session_rsvps r JOIN members m ON m.id = r.member_id
       LEFT JOIN club_members cm ON cm.club_id = r.club_id AND cm.member_id = r.member_id LEFT JOIN member_photos ph ON ph.member_id = r.member_id WHERE r.club_id = ? ORDER BY r.created_at`, ctx.clubId),
    ...(ctx.playerId ? { myMember: st(db, "SELECT member_id FROM club_members WHERE club_id = ? AND player_id = ? AND status = 'approved'", ctx.clubId, ctx.playerId),
      myGames: st(db, STREAK_SQL, ctx.playerId) } : {}),
    ...(admin ? {
      joinRequests: st(db, `SELECT cm.id, cm.status, cm.message, cm.requested_at, m.display_name, m.username, m.area, m.gender, coalesce(m.play_level, m.level) AS level, ph.photo_key,
          CASE WHEN p.member_id IS NULL THEN p.id END AS claim_id, CASE WHEN p.member_id IS NULL THEN p.display_name END AS claim_name,
          CASE WHEN p.member_id IS NULL THEN p.current_rating END AS claim_rating
        FROM club_members cm JOIN members m ON m.id = cm.member_id LEFT JOIN member_photos ph ON ph.member_id = m.id LEFT JOIN players p ON p.id = cm.player_id
       WHERE cm.club_id = ? AND cm.status = 'pending' AND cm.invited_at IS NULL ORDER BY cm.requested_at`, ctx.clubId),
      linkInvites: st(db, `SELECT cm.player_id, cm.invited_at, m.display_name, m.username FROM club_members cm JOIN members m ON m.id = cm.member_id
       WHERE cm.club_id = ? AND cm.status = 'pending' AND cm.invited_at IS NOT NULL`, ctx.clubId),
      members: st(db, `SELECT cm.id, cm.player_id, cm.decided_at, m.display_name, m.username, m.area, m.gender, ph.photo_key,
         CASE WHEN ac.id IS NULL OR ac.revoked_at IS NOT NULL THEN 1 ELSE 0 END AS signed_out FROM club_members cm JOIN members m ON m.id = cm.member_id
         LEFT JOIN member_photos ph ON ph.member_id = m.id LEFT JOIN access_codes ac ON ac.id = cm.access_code_id WHERE cm.club_id = ? AND cm.status = 'approved' ORDER BY m.display_name`, ctx.clubId),
    } : {}),
    session: st(db, `SELECT id, title, starts_at, ends_at, state, competition_mode, default_format, ranked_default, target_points, queue_revision, config, location${ctx.role === 'player' ? '' : ', checkin_key'} FROM sessions WHERE id = ${sidSql} AND club_id = ?`, sidArg, ctx.clubId),
    sessionCourts: st(db, `SELECT sc.id, sc.court_id, sc.available, sc.display_order, c.name FROM session_courts sc JOIN courts c ON c.id = sc.court_id WHERE sc.session_id = ${sidSql} ORDER BY sc.display_order`, sidArg),
    queue: st(db, `SELECT player_id, state, checked_in_at, eligible_since, queue_order, games_played, bypass_count, total_wait_seconds, reserved_match_id FROM queue_entries WHERE session_id = ${sidSql}`, sidArg),
    matches: st(db, `SELECT * FROM matches WHERE id IN (${liveMatches}) ORDER BY assigned_at DESC`, sidArg),
    matchPlayers: st(db, `SELECT match_id, player_id, team, rating_before, rating_after, rating_delta, ${parts}wait_seconds, active FROM match_players WHERE match_id IN (${liveMatches})`, sidArg),
    proposal: st(db, `SELECT * FROM match_proposals WHERE session_id = ${sidSql} AND status = 'open' AND expires_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, sidArg, now),
  }
  const keys = Object.keys(q)
  const out = await db.batch(keys.map(k => q[k])) as { results?: Record<string, unknown>[] }[]
  const r: Record<string, Record<string, unknown>[]> = Object.fromEntries(keys.map((k, i) => [k, out[i]?.results ?? []]))

  const club = r.club[0] as (Record<string, unknown> & { settings: string; public_visibility: number; listed: number }) | undefined
  if (!club) throw err('PH_NOT_FOUND', 'Club not found.')
  const rsvps = r.rsvps as unknown as { session_id: string; member_id: string; display_name: string; player_id: string | null; photo_key: string | null }[]
  const myMember = (r.myMember?.[0] ?? null) as { member_id: string } | null
  const schedule = (r.upcoming as { id: string; config: string }[]).map(u => {
    const going = rsvps.filter(x => x.session_id === u.id)
    return { ...u, config: parse(u.config, {}), going: going.map(g => ({ name: g.display_name, player_id: g.player_id, photo_key: g.photo_key ?? null })), going_count: going.length,
      i_am_going: !!myMember && going.some(g => g.member_id === myMember.member_id) }
  })
  // sign-up pages and their lists, for the games coming up and the one on now
  const session = r.session[0] as (Record<string, unknown> & { config: string; id: string }) | undefined
  const ev = await clubEvents(db, ctx.clubId, [...schedule.map(g => g.id), ...(session ? [session.id] : [])], admin)
  for (const g of schedule as (typeof schedule[number] & { event?: unknown; signups?: unknown })[]) {
    const e = ev.events.get(g.id)
    if (!e) continue
    g.event = { share_key: e.share_key, fee: e.fee, details: e.details, map_url: e.map_url, guests_max: e.guests_max }
    g.signups = ev.signups.get(g.id) ?? []
  }
  let live: Record<string, unknown> | null = null
  if (session) {
    const proposal = r.proposal[0] as (Record<string, unknown> & { team_a: string; team_b: string; explanation: string }) | undefined
    live = {
      session: { ...session, config: parse(session.config, {}) },
      courts: r.sessionCourts, queue: r.queue, matches: r.matches, match_players: r.matchPlayers,
      signups: session && ev.events.has(session.id) ? ev.signups.get(session.id)?.filter(x => x.status === 'confirmed') ?? [] : [],
      event_fee: session ? ev.events.get(session.id)?.fee ?? null : null,
      proposal: proposal ? { ...proposal, team_a: JSON.parse(proposal.team_a), team_b: JSON.parse(proposal.team_b), explanation: JSON.parse(proposal.explanation) } : null,
    }
  }
  const stars = await clubStars(db, ctx.clubId, club.settings)
  return {
    club: { ...club, public_visibility: !!club.public_visibility, listed: !!club.listed, settings: undefined },
    settings: clubSettings(club),
    announcements: newsOf(club),
    me: { role: ctx.role, label: ctx.actorLabel, code_id: ctx.actor, player_id: ctx.playerId ?? null, streak: r.myGames ? streakOf(r.myGames.map(x => !!x.won)) : null },
    schedule, join_requests: r.joinRequests ?? [], members: r.members ?? [], link_invites: r.linkInvites ?? [],
    ...(admin ? { dupr_ids: duprIdsOf(club), recount: await recountState(ctx, ctx.clubId) } : {}),
    players: (r.players as { id: string; has_account: unknown }[]).map(p => { const g = stars.statsOf(p.id); return { ...p, has_account: !!p.has_account, ranked_games: g.games, ranked_wins: g.wins, star: stars.of(p.id) } }),
    courts: r.courts, sessions: r.sessions, live, seq: club.write_seq as number, server_time: now,
  }
}

/** Completed and cancelled matches with their players, plus rating history, for rankings, history, CSV and stats. */
export async function results(ctx: Ctx, q: { from?: number; to?: number; player?: string | null }) {
  const db = ctx.db
  const from = Number.isFinite(q.from) ? q.from! : 0, to = Number.isFinite(q.to) ? q.to! : 8.64e15
  const pf = q.player ? idArg(q.player, 'Player') : null
  const ms = await rows<{ id: string }>(db,
    `SELECT m.id, m.session_id, m.session_court_id, m.format, m.mode, m.ranked, m.target_points, m.status, m.score_a, m.score_b, m.winning_team, m.assigned_at, m.started_at, m.ended_at, m.cancel_reason, m.override_reason, c.name court_name, s.title session_title
       FROM matches m JOIN session_courts sc ON sc.id = m.session_court_id JOIN courts c ON c.id = sc.court_id JOIN sessions s ON s.id = m.session_id
      WHERE m.club_id = ? AND m.status IN ('completed', 'cancelled') AND m.ended_at >= ? AND m.ended_at < ?
        ${pf ? 'AND EXISTS (SELECT 1 FROM match_players x WHERE x.match_id = m.id AND x.player_id = ?)' : ''}
      ORDER BY m.ended_at DESC LIMIT 5000`, ...[ctx.clubId, from, to, ...(pf ? [pf] : [])])
  const mps = await rows(db,
    `SELECT mp.match_id, mp.player_id, mp.team, mp.rating_before, mp.rating_after, mp.rating_delta, ${(await hasParts(db)) ? 'mp.rating_parts, ' : ''}mp.wait_seconds FROM match_players mp
      WHERE mp.match_id IN (SELECT m.id FROM matches m WHERE m.club_id = ? AND m.status IN ('completed', 'cancelled') AND m.ended_at >= ? AND m.ended_at < ? ORDER BY m.ended_at DESC LIMIT 5000)`, ctx.clubId, from, to)
  const history = await rows(db, `SELECT id, player_id, match_id, rating_before, delta, rating_after, reason, note, created_at FROM rating_history WHERE club_id = ? ${pf ? 'AND player_id = ?' : ''} ORDER BY created_at, id`, ...[ctx.clubId, ...(pf ? [pf] : [])])
  const stars = await clubStars(db, ctx.clubId)
  for (const x of mps as { match_id: string; player_id: string; star_delta?: number }[]) { const d = stars.deltas.get(`${x.match_id}:${x.player_id}`); if (d != null) x.star_delta = d }
  return { matches: ms, match_players: mps, rating_history: history }
}

export async function auditLog(ctx: Ctx) {
  requireRole(ctx, 'admin')
  return rows(ctx.db, 'SELECT id, actor, action, target, details, created_at FROM audit_log WHERE club_id = ? ORDER BY created_at DESC, id DESC LIMIT 300', ctx.clubId)
}

export async function accessCodes(ctx: Ctx) {
  requireRole(ctx, 'admin')
  return rows(ctx.db, `SELECT c.id, c.label, c.role, c.created_at, c.last_used_at, c.revoked_at, m.username AS account FROM access_codes c
    LEFT JOIN club_members cm ON cm.access_code_id = c.id AND cm.status = 'approved' LEFT JOIN members m ON m.id = cm.member_id
    WHERE c.club_id = ? ORDER BY c.revoked_at IS NOT NULL, c.created_at`, ctx.clubId)
}

/** Read-only board for a club that turned on public view. Names and scores only: no ids, contacts or ratings history. */
export async function publicBoard(db: DB, slug: string, now: number, since?: number) {
  const club = await row<{ id: string; name: string; timezone: string; public_visibility: number; listed: number; settings: string; write_seq: number }>(db, 'SELECT id, name, timezone, public_visibility, listed, settings, write_seq FROM clubs WHERE slug = ?', slug.toLowerCase())
  if (!club || !club.public_visibility) return null
  // a TV polls often: when nothing changed it gets a tiny answer from one read
  if (since !== undefined && since === club.write_seq) return { unchanged: true, seq: club.write_seq }
  const sid = "(SELECT id FROM sessions WHERE club_id = ? AND state = 'active' ORDER BY starts_at DESC LIMIT 1)"
  const [sessR, scR, liveR, namesR, queueR, leadersR, nextR] = await db.batch([
    st(db, "SELECT id, title, target_points FROM sessions WHERE club_id = ? AND state = 'active' ORDER BY starts_at DESC LIMIT 1", club.id),
    st(db, `SELECT sc.id, c.name FROM session_courts sc JOIN courts c ON c.id = sc.court_id WHERE sc.session_id = ${sid} AND sc.available = 1 ORDER BY sc.display_order`, club.id),
    st(db, `SELECT id, session_court_id, score_a, score_b, status, target_points FROM matches WHERE session_id = ${sid} AND status IN ('assigned', 'in_progress')`, club.id),
    st(db, `SELECT mp.match_id, mp.team, p.display_name FROM match_players mp JOIN players p ON p.id = mp.player_id WHERE mp.session_id = ${sid} AND mp.active = 1`, club.id),
    st(db, `SELECT p.display_name FROM queue_entries q JOIN players p ON p.id = q.player_id WHERE q.session_id = ${sid} AND q.state = 'waiting' ORDER BY q.eligible_since, q.games_played, q.queue_order`, club.id),
    st(db, 'SELECT id, display_name name, current_rating rating FROM players WHERE club_id = ? AND archived_at IS NULL', club.id),
    // the teams drawn for the next game, so the TV can show who goes on court next
    st(db, `SELECT team_a, team_b, explanation FROM match_proposals WHERE session_id = ${sid} AND status = 'open' AND expires_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, club.id, now),
  ])
  const res = <T,>(r: unknown) => ((r as { results?: T[] })?.results ?? []) as T[]
  const session = res<{ id: string; title: string; target_points: number }>(sessR)[0] ?? null
  let courts: unknown[] = [], queue: string[] = []
  let next: { court: string | null; team_a: string[]; team_b: string[] } | null = null
  if (session) {
    const sc = res<{ id: string; name: string }>(scR)
    const live = res<{ id: string; session_court_id: string; score_a: number; score_b: number; status: string; target_points: number }>(liveR)
    const names = res<{ match_id: string; team: string; display_name: string }>(namesR)
    courts = sc.map(c => { const m = live.find(x => x.session_court_id === c.id); return { name: c.name, match: m ? { score_a: m.score_a, score_b: m.score_b, status: m.status, target: m.target_points,
      team_a: names.filter(n => n.match_id === m.id && n.team === 'A').map(n => n.display_name), team_b: names.filter(n => n.match_id === m.id && n.team === 'B').map(n => n.display_name) } : null } })
    queue = res<{ display_name: string }>(queueR).map(x => x.display_name)
    const np = res<{ team_a: string; team_b: string; explanation: string }>(nextR)[0]
    if (np) {
      try {
        const ids = (j: string) => JSON.parse(j) as string[]
        const all = res<{ id: string; name: string }>(leadersR)
        const nameOf = (id: string) => all.find(p => p.id === id)?.name ?? 'Player'
        const ex = JSON.parse(np.explanation) as { court_name?: string | null }
        next = { court: ex.court_name ?? null, team_a: ids(np.team_a).map(nameOf), team_b: ids(np.team_b).map(nameOf) }
      } catch { next = null }
    }
  }
  // Top 10 in the same order as Rankings: star rank, then rating, then point difference
  const stars = await clubStars(db, club.id, club.settings)
  // games, wins and point difference come from the saved star replay, not a scan of every past game
  const leaders = res<{ id: string; name: string; rating: number }>(leadersR)
    .map(l => ({ ...l, ...stars.statsOf(l.id), star: stars.of(l.id) }))
    .filter(l => l.games >= 1)
    .sort((a, b) => b.star.score - a.star.score || b.rating - a.rating || (b.diff ?? 0) - (a.diff ?? 0) || (a.id < b.id ? -1 : 1))
    .slice(0, 10)
    // the rating stays hidden on the public board, like a game's MMR
    .map(({ id: _id, diff: _diff, rating: _rating, ...l }) => l)
  return { club: { name: club.name, timezone: club.timezone, listed: !!club.listed }, session: session ? { title: session.title, target: session.target_points } : null, courts, queue, next, leaders, at: now, seq: club.write_seq }
}
