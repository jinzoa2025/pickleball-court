/**
 * Star ranks for a club, replayed from its ranked games (see domain/stars).
 * The replay is saved in star_cache and reused until a write that could change ranked games bumps its seq,
 * so a busy game day reads one saved row per refresh instead of every past game.
 */
import type { DB } from './db'
import { replayStars, startRank, type StarMatch, type StarRank } from '../domain/stars'
import { clubSettings } from './ops'
import { rows, row } from './util'

/** Games, wins and point difference in ranked games, per player. */
export interface RankedStats { games: number; wins: number; diff: number }
interface Built { ranks: [string, StarRank][]; deltas: [string, number][]; stats: [string, RankedStats][] }

async function build(db: DB, clubId: string, gap: number): Promise<Built> {
  const ms = await rows<{ id: string; winning_team: 'A' | 'B'; score_a: number; score_b: number }>(db,
    "SELECT id, winning_team, score_a, score_b FROM matches WHERE club_id = ? AND status = 'completed' AND ranked = 1 AND winning_team IS NOT NULL ORDER BY ended_at, id", clubId)
  const mps = await rows<{ match_id: string; player_id: string; team: 'A' | 'B'; rating_before: number }>(db,
    "SELECT mp.match_id, mp.player_id, mp.team, mp.rating_before FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE m.club_id = ? AND m.status = 'completed' AND m.ranked = 1 AND m.winning_team IS NOT NULL", clubId)
  const by = new Map<string, StarMatch['players']>()
  for (const x of mps) { const l = by.get(x.match_id) ?? []; l.push(x); by.set(x.match_id, l) }
  const matches: StarMatch[] = ms.map(m => ({ id: m.id, winner: m.winning_team, score_a: m.score_a, score_b: m.score_b, players: by.get(m.id) ?? [] }))
  const r = replayStars(matches, gap)
  const stats = new Map<string, RankedStats>()
  for (const m of matches) for (const x of m.players) {
    const s = stats.get(x.player_id) ?? { games: 0, wins: 0, diff: 0 }
    s.games++
    if (x.team === m.winner) s.wins++
    s.diff += x.team === 'A' ? m.score_a - m.score_b : m.score_b - m.score_a
    stats.set(x.player_id, s)
  }
  return { ranks: [...r.ranks], deltas: [...r.deltas], stats: [...stats] }
}

export async function clubStars(db: DB, clubId: string, settings?: string) {
  const s = settings ?? (await row<{ settings: string }>(db, 'SELECT settings FROM clubs WHERE id = ?', clubId))?.settings ?? '{}'
  const gap = clubSettings({ settings: s }).upset_gap
  let built: Built | null = null
  let seq = 0
  let cache = true
  try {
    const c = await row<{ seq: number; built_seq: number | null; gap: number | null; data: string | null }>(db, 'SELECT seq, built_seq, gap, data FROM star_cache WHERE club_id = ?', clubId)
    seq = c?.seq ?? 0
    if (c && c.data && c.built_seq === c.seq && c.gap === gap) built = JSON.parse(c.data) as Built
  } catch { cache = false /* no cache table yet: work it out every time */ }
  if (!built) {
    built = await build(db, clubId, gap)
    if (cache) {
      try {
        // saved only if no rank-changing write landed since seq was read
        await db.prepare(`INSERT INTO star_cache (club_id, seq, built_seq, gap, data) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(club_id) DO UPDATE SET built_seq = excluded.built_seq, gap = excluded.gap, data = excluded.data WHERE star_cache.seq = excluded.built_seq`)
          .bind(clubId, seq, seq, gap, JSON.stringify(built)).run()
      } catch { /* fine: the next read works it out again */ }
    }
  }
  const ranks = new Map(built.ranks), deltas = new Map(built.deltas), stats = new Map(built.stats)
  const of = (id: string): StarRank => ranks.get(id) ?? startRank()
  const statsOf = (id: string): RankedStats => stats.get(id) ?? { games: 0, wins: 0, diff: 0 }
  return { of, deltas, statsOf }
}
