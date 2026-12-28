/**
 * Recount every ranked game with fixed points, from each player's starting rating, in the order the games ended.
 * Today's ratings and game changes are saved first, so the recount can be undone until the next ranked game ends.
 *
 * Club ops (admin): recountRatings { confirm: 'RECOUNT' }, undoRecount.
 */
import type { Stmt } from './db'
import { audit, clubSettings, mutate, pointsFor, requireRole, type Ctx } from './ops'
import { clampRating } from '../domain/elo'
import type { Team } from '../domain/types'
import { err, newId, parse, row, rows, st } from './util'

export const RECOUNT_CONFIRM = 'RECOUNT'

type MP = { id: string; match_id: string; player_id: string; team: Team; rating_before: number; rating_after: number | null; rating_delta: number | null; rating_parts: string | null; active: number }
type RH = { id: number; player_id: string; match_id: string | null; rating_before: number; delta: number; rating_after: number; reason: string; note: string | null; created_at: number }
interface Snapshot { players: Record<string, number>; mps: Record<string, [number, number | null, number | null, string | null]>; history: Record<string, [number, number, number, string | null]> }

export async function recountPlan(ctx: Ctx, club: { id: string; settings: string }) {
  const db = ctx.db
  const players = await rows<{ id: string; initial_rating: number; current_rating: number }>(db, 'SELECT id, initial_rating, current_rating FROM players WHERE club_id = ?', club.id)
  const matches = await rows<{ id: string; score_a: number; score_b: number; winning_team: Team; ended_at: number }>(db,
    "SELECT id, score_a, score_b, winning_team, ended_at FROM matches WHERE club_id = ? AND status = 'completed' AND ranked = 1 ORDER BY ended_at, id", club.id)
  const mps = await rows<MP>(db, 'SELECT id, match_id, player_id, team, rating_before, rating_after, rating_delta, rating_parts, active FROM match_players WHERE club_id = ?', club.id)
  const history = await rows<RH>(db, "SELECT id, player_id, match_id, rating_before, delta, rating_after, reason, note, created_at FROM rating_history WHERE club_id = ? AND reason <> 'initial' ORDER BY created_at, id", club.id)
  const rules = clubSettings(club)
  const cur = new Map(players.map(p => [p.id, p.initial_rating]))
  const byMatch = new Map<string, MP[]>()
  for (const x of mps) { const l = byMatch.get(x.match_id) ?? []; l.push(x); byMatch.set(x.match_id, l) }
  const histByMatch = new Map<string, RH[]>()
  for (const h of history) if (h.match_id) { const l = histByMatch.get(h.match_id) ?? []; l.push(h); histByMatch.set(h.match_id, l) }
  // hand-set ratings (no game) keep their change, at the time they were made
  const manual = history.filter(h => h.reason === 'admin_adjustment' && !h.match_id)

  const stmts: Stmt[] = []
  const snap: Snapshot = { players: Object.fromEntries(players.map(p => [p.id, p.current_rating])), mps: {}, history: {} }
  const keepMp = (x: MP) => { snap.mps[x.id] = [x.rating_before, x.rating_after, x.rating_delta, x.rating_parts] }
  const keepH = (h: RH) => { snap.history[String(h.id)] = [h.rating_before, h.delta, h.rating_after, h.note] }
  let mi = 0, hi = 0
  const applyManual = (h: RH) => {
    const before = cur.get(h.player_id) ?? h.rating_before, after = clampRating(before + h.delta)
    cur.set(h.player_id, after); keepH(h)
    stmts.push(st(db, 'UPDATE rating_history SET rating_before = ?, delta = ?, rating_after = ? WHERE id = ?', before, after - before, after, h.id))
  }
  while (mi < matches.length) {
    const m = matches[mi]
    while (hi < manual.length && manual[hi].created_at < m.ended_at) applyManual(manual[hi++])
    const team = (byMatch.get(m.id) ?? []).map(x => ({ ...x, rating_before: cur.get(x.player_id) ?? x.rating_before }))
    const pts = pointsFor(team, m.winning_team, m.score_a, m.score_b, rules)
    for (const x of team) {
      const orig = byMatch.get(m.id)!.find(y => y.id === x.id)!
      const p = pts(x), before = x.rating_before, after = clampRating(before + p.delta)
      cur.set(x.player_id, after); keepMp(orig)
      stmts.push(st(db, 'UPDATE match_players SET rating_before = ?, rating_after = ?, rating_delta = ?, rating_parts = ? WHERE id = ?', before, after, after - before, JSON.stringify(p.parts), x.id))
      for (const h of (histByMatch.get(m.id) ?? []).filter(h => h.player_id === x.player_id)) {
        keepH(h)
        // the game row gets the new change; a later score fix is already counted in it, so it becomes 0
        if (h.reason === 'match') stmts.push(st(db, 'UPDATE rating_history SET rating_before = ?, delta = ?, rating_after = ? WHERE id = ?', before, after - before, after, h.id))
        else stmts.push(st(db, 'UPDATE rating_history SET rating_before = ?, delta = 0, rating_after = ? WHERE id = ?', after, after, h.id))
      }
    }
    mi++
  }
  while (hi < manual.length) applyManual(manual[hi++])
  // games on court now start from the recounted rating
  for (const x of mps.filter(y => y.active)) { keepMp(x); stmts.push(st(db, 'UPDATE match_players SET rating_before = ? WHERE id = ?', cur.get(x.player_id) ?? x.rating_before, x.id)) }
  const moved: { player_id: string; from: number; to: number }[] = []
  for (const p of players) {
    const to = cur.get(p.id) ?? p.current_rating
    if (to !== p.current_rating) { moved.push({ player_id: p.id, from: p.current_rating, to }); stmts.push(st(db, 'UPDATE players SET current_rating = ?, updated_at = ? WHERE id = ?', to, ctx.now(), p.id)) }
  }
  return { stmts, snap, moved, games: matches.length }
}

export async function recountRatings(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  if (a.confirm !== RECOUNT_CONFIRM) throw err('PH_INVALID', 'Please confirm the recount.')
  return mutate(ctx, 'recountRatings', null, async club => {
    if (await row(ctx.db, "SELECT 1 FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE m.club_id = ? AND mp.active = 1 AND m.status = 'in_progress' AND m.ranked = 1 LIMIT 1", club.id))
      throw err('PH_CONFLICT', 'A ranked game is being played. Recount after it ends.')
    const plan = await recountPlan(ctx, club)
    const id = newId(), now = ctx.now()
    return {
      stmts: [st(ctx.db, 'INSERT INTO rating_snapshots (id, club_id, reason, data, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, club.id, 'recount', JSON.stringify(plan.snap), ctx.actorLabel, now),
        ...plan.stmts, audit(ctx, 'rating.recount', club.id, { games: plan.games, moved: plan.moved, snapshot: id })],
      result: { games: plan.games, moved: plan.moved, snapshot: id },
    }
  })
}

export async function undoRecount(ctx: Ctx) {
  requireRole(ctx, 'admin')
  return mutate(ctx, 'undoRecount', null, async club => {
    const s = await row<{ id: string; data: string; created_at: number }>(ctx.db, 'SELECT id, data, created_at FROM rating_snapshots WHERE club_id = ? AND restored_at IS NULL ORDER BY created_at DESC LIMIT 1', club.id)
    if (!s) throw err('PH_NOT_FOUND', 'There is no recount to undo.')
    if (await row(ctx.db, "SELECT 1 FROM matches WHERE club_id = ? AND ranked = 1 AND status = 'completed' AND ended_at > ?", club.id, s.created_at))
      throw err('PH_CONFLICT', 'Ranked games have ended since the recount, so it can no longer be undone.')
    const d = parse<Snapshot>(s.data, { players: {}, mps: {}, history: {} })
    const now = ctx.now()
    const stmts: Stmt[] = []
    for (const [id, r] of Object.entries(d.players)) stmts.push(st(ctx.db, 'UPDATE players SET current_rating = ?, updated_at = ? WHERE id = ? AND club_id = ?', r, now, id, club.id))
    for (const [id, [b, af, dl, pt]] of Object.entries(d.mps)) stmts.push(st(ctx.db, 'UPDATE match_players SET rating_before = ?, rating_after = ?, rating_delta = ?, rating_parts = ? WHERE id = ? AND club_id = ?', b, af, dl, pt, id, club.id))
    for (const [id, [b, dl, af]] of Object.entries(d.history)) stmts.push(st(ctx.db, 'UPDATE rating_history SET rating_before = ?, delta = ?, rating_after = ? WHERE id = ? AND club_id = ?', b, dl, af, Number(id), club.id))
    stmts.push(st(ctx.db, 'UPDATE rating_snapshots SET restored_at = ? WHERE id = ?', now, s.id), audit(ctx, 'rating.recount_undo', club.id, { snapshot: s.id }))
    return { stmts, result: { restored: s.id } }
  })
}

/** Whether a recount can be undone now, for the Settings screen. */
export async function recountState(ctx: Ctx, clubId: string) {
  const s = await row<{ created_at: number }>(ctx.db, 'SELECT created_at FROM rating_snapshots WHERE club_id = ? AND restored_at IS NULL ORDER BY created_at DESC LIMIT 1', clubId).catch(() => null)
  if (!s) return null
  const later = await row(ctx.db, "SELECT 1 FROM matches WHERE club_id = ? AND ranked = 1 AND status = 'completed' AND ended_at > ?", clubId, s.created_at)
  return { at: s.created_at, can_undo: !later }
}

export const RECOUNT_OPS = { recountRatings, undoRecount: (ctx: Ctx) => undoRecount(ctx) }
