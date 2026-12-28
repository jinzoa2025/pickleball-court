/** Star ranks for a club, replayed from its ranked games (see domain/stars). Cheap: a club has hundreds of games, not millions. */
import type { DB } from './db'
import { replayStars, startRank, type StarMatch, type StarRank } from '../domain/stars'
import { clubSettings } from './ops'
import { rows, row } from './util'

export async function clubStars(db: DB, clubId: string, settings?: string) {
  const s = settings ?? (await row<{ settings: string }>(db, 'SELECT settings FROM clubs WHERE id = ?', clubId))?.settings ?? '{}'
  const gap = clubSettings({ settings: s }).upset_gap
  const ms = await rows<{ id: string; winning_team: 'A' | 'B'; score_a: number; score_b: number }>(db,
    "SELECT id, winning_team, score_a, score_b FROM matches WHERE club_id = ? AND status = 'completed' AND ranked = 1 AND winning_team IS NOT NULL ORDER BY ended_at, id", clubId)
  const mps = await rows<{ match_id: string; player_id: string; team: 'A' | 'B'; rating_before: number }>(db,
    "SELECT mp.match_id, mp.player_id, mp.team, mp.rating_before FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE m.club_id = ? AND m.status = 'completed' AND m.ranked = 1", clubId)
  const by = new Map<string, StarMatch['players']>()
  for (const x of mps) { const l = by.get(x.match_id) ?? []; l.push(x); by.set(x.match_id, l) }
  const matches: StarMatch[] = ms.map(m => ({ id: m.id, winner: m.winning_team, score_a: m.score_a, score_b: m.score_b, players: by.get(m.id) ?? [] }))
  const r = replayStars(matches, gap)
  const of = (id: string): StarRank => r.ranks.get(id) ?? startRank()
  return { of, deltas: r.deltas }
}
