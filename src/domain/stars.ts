/**
 * Star ranks, like a mobile game ladder (algorithm stars-1).
 * A ranked win is +1 star, a loss −1. Beating a stronger pair gives 1 bonus star, and a loss by just 2 points keeps the star.
 * A win with full stars moves you up one division, starting it with 1 star. A loss at 0 stars drops you one division,
 * never into a lower tier. Mythic has no divisions and keeps counting stars.
 * Rating points stay in the background: fair teams, who counts as stronger, and tiebreaks.
 */
import type { Division } from './elo'

export const LADDER: { tier: Division; divs: number; stars: number }[] = [
  { tier: 'Warrior', divs: 3, stars: 5 }, { tier: 'Elite', divs: 3, stars: 5 }, { tier: 'Master', divs: 4, stars: 5 },
  { tier: 'Grandmaster', divs: 5, stars: 5 }, { tier: 'Epic', divs: 5, stars: 5 }, { tier: 'Legend', divs: 5, stars: 5 }, { tier: 'Mythic', divs: 0, stars: 0 },
]
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V']

/** t: tier index in LADDER; d: division number (lowest = divs, top = 1; 0 in Mythic); s: stars in the division. */
export interface StarState { t: number; d: number; s: number }
export interface StarRank {
  tier: Division; div: number; stars: number; need: number; label: string
  /** the next step up, like "Elite I", or null in Mythic */
  next: string | null
  /** a single number that orders ranks: every star earned from Warrior III with 0 stars */
  score: number
}
export const START: StarState = { t: 0, d: LADDER[0].divs, s: 0 }

const nameOf = (t: number, d: number) => LADDER[t].divs ? `${LADDER[t].tier} ${ROMAN[d]}` : LADDER[t].tier
function up(p: StarState): StarState {
  const L = LADDER[p.t]
  if (!L.divs) return { ...p, s: p.s + 1 }
  if (p.s < L.stars) return { ...p, s: p.s + 1 }
  // full: move up and start with 1 star
  if (p.d > 1) return { t: p.t, d: p.d - 1, s: 1 }
  const t = p.t + 1
  return { t, d: LADDER[t].divs, s: 1 }
}
function down(p: StarState): StarState {
  const L = LADDER[p.t]
  if (p.s > 0) return { ...p, s: p.s - 1 }
  if (L.divs && p.d < L.divs) return { t: p.t, d: p.d + 1, s: L.stars - 1 }
  return p // the lowest division of a tier, or Mythic at 0: never drops a tier
}
export interface StarGame { won: boolean; upset: boolean; close: boolean }
/** One ranked game's effect: the new state and the stars gained or lost (as steps, for the breakdown). */
export function applyGame(p: StarState, g: StarGame): { state: StarState; delta: number } {
  if (g.won) {
    let s = up(p)
    if (g.upset) s = up(s)
    return { state: s, delta: g.upset ? 2 : 1 }
  }
  if (g.close) return { state: p, delta: 0 }
  return { state: down(p), delta: -1 }
}
export function starRank(p: StarState): StarRank {
  let score = 0
  for (let i = 0; i < p.t; i++) score += LADDER[i].divs * LADDER[i].stars
  const L = LADDER[p.t]
  score += L.divs ? (L.divs - p.d) * L.stars + p.s : p.s
  const next = !L.divs ? null : p.d > 1 ? nameOf(p.t, p.d - 1) : nameOf(p.t + 1, LADDER[p.t + 1].divs)
  return { tier: L.tier, div: L.divs ? p.d : 0, stars: p.s, need: L.stars, label: nameOf(p.t, p.d), next, score }
}
/** Stars still needed to reach the next division, counting the win that moves you up. */
export function winsToNext(r: StarRank): number | null {
  return r.next ? r.need - r.stars + 1 : null
}

export interface StarMatch { id: string; winner: 'A' | 'B'; score_a: number; score_b: number; players: { player_id: string; team: 'A' | 'B'; rating_before: number }[] }
/**
 * Every player's star rank, from all ranked games in the order they ended, starting at Warrior III with 0 stars.
 * upsetGap is the club's "stronger pair" gap in rating points. Also returns each game's star change per player.
 */
export function replayStars(matches: StarMatch[], upsetGap: number) {
  const state = new Map<string, StarState>()
  const deltas = new Map<string, number>() // `${match}:${player}`
  for (const m of matches) {
    const avg = (t: 'A' | 'B') => { const xs = m.players.filter(x => x.team === t); return xs.reduce((s, x) => s + x.rating_before, 0) / Math.max(1, xs.length) }
    for (const x of m.players) {
      const other = x.team === 'A' ? 'B' : 'A'
      const won = x.team === m.winner
      const mine = x.team === 'A' ? m.score_a : m.score_b, theirs = x.team === 'A' ? m.score_b : m.score_a
      const r = applyGame(state.get(x.player_id) ?? START, { won, upset: won && avg(other) - avg(x.team) >= upsetGap, close: !won && theirs - mine <= 2 })
      state.set(x.player_id, r.state)
      deltas.set(`${m.id}:${x.player_id}`, r.delta)
    }
  }
  const ranks = new Map<string, StarRank>()
  for (const [id, s] of state) ranks.set(id, starRank(s))
  return { ranks, deltas }
}
export const startRank = () => starRank(START)
