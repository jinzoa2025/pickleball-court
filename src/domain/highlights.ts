/** Highlights for a set of finished games: the longest, the shortest, the closest, the biggest win, and who won most. */

export interface HLMatch { id: string; status: string; score_a: number; score_b: number; winning_team: 'A' | 'B' | null; assigned_at: number; started_at: number | null; ended_at: number | null }
export interface HLPlayer { match_id: string; player_id: string; team: 'A' | 'B' }

export interface Highlights {
  games: number
  points: number
  /** average game length in minutes, from games with a clean start and end */
  avg_min: number | null
  longest: { id: string; min: number } | null
  shortest: { id: string; min: number } | null
  closest: { id: string; margin: number } | null
  biggest: { id: string; margin: number } | null
  most_points: { id: string; points: number } | null
  top: { player_id: string; wins: number; games: number }[]
}

/** Games left open longer than this did not really last that long, so they are left out of the times. */
export const MAX_GAME_MIN = 120

export function gameMinutes(m: HLMatch): number | null {
  if (m.ended_at == null) return null
  const start = m.started_at ?? m.assigned_at
  const min = (m.ended_at - start) / 60_000
  return min >= 1 && min <= MAX_GAME_MIN ? Math.round(min) : null
}

export function highlights(matches: HLMatch[], players: HLPlayer[]): Highlights {
  const done = matches.filter(m => m.status === 'completed' && m.winning_team)
  const h: Highlights = { games: done.length, points: 0, avg_min: null, longest: null, shortest: null, closest: null, biggest: null, most_points: null, top: [] }
  let timed = 0, total = 0
  const ids = new Set(done.map(m => m.id))
  // newest first, so ties go to the most recent game
  for (const m of [...done].sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0))) {
    const pts = m.score_a + m.score_b, margin = Math.abs(m.score_a - m.score_b)
    h.points += pts
    const min = gameMinutes(m)
    if (min != null) {
      timed++; total += min
      if (!h.longest || min > h.longest.min) h.longest = { id: m.id, min }
      if (!h.shortest || min < h.shortest.min) h.shortest = { id: m.id, min }
    }
    if (!h.closest || margin < h.closest.margin) h.closest = { id: m.id, margin }
    if (!h.biggest || margin > h.biggest.margin) h.biggest = { id: m.id, margin }
    if (!h.most_points || pts > h.most_points.points) h.most_points = { id: m.id, points: pts }
  }
  if (timed) h.avg_min = Math.round(total / timed)
  // a shortest game that is also the longest tells nothing
  if (h.longest && h.shortest && h.longest.id === h.shortest.id) h.shortest = null
  if (h.closest && h.biggest && h.closest.id === h.biggest.id) h.biggest = null
  const winner = new Map(done.map(m => [m.id, m.winning_team]))
  const tally = new Map<string, { wins: number; games: number }>()
  for (const p of players) {
    if (!ids.has(p.match_id)) continue
    const t = tally.get(p.player_id) ?? { wins: 0, games: 0 }
    t.games++; if (winner.get(p.match_id) === p.team) t.wins++
    tally.set(p.player_id, t)
  }
  const most = Math.max(0, ...[...tally.values()].map(t => t.wins))
  if (most > 0) h.top = [...tally].filter(([, t]) => t.wins === most).map(([player_id, t]) => ({ player_id, ...t }))
    .sort((a, b) => a.games - b.games || (a.player_id < b.player_id ? -1 : 1))
  return h
}
