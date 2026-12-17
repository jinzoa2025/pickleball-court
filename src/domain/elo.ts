/** Internal club Elo. eloDelta is the original zero-sum rule (elo-1). Ranked games now use ratingChange (elo-2). */
export function expectedScore(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400))
}
/** Postgres round(numeric) rounds half away from zero. */
export function roundHalfAway(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x) + 1e-12)
}
export function eloDelta(avgA: number, avgB: number, aWon: boolean, k = 32): number {
  const d = roundHalfAway(k * ((aWon ? 1 : 0) - expectedScore(avgA, avgB)))
  return d === 0 ? 0 : d
}
/** Score gap: a 2-point win counts 0.75, a shutout counts 1.25, and the rest falls in between. */
export function marginFactor(winnerScore: number, loserScore: number, target: number): number {
  const gap = Math.max(0, winnerScore - loserScore)
  const span = Math.max(1, target - 2)
  return 0.75 + 0.5 * Math.min(1, Math.max(0, (gap - 2) / span))
}
/** New players (fewer ranked games than newGames) move 25% faster than the club speed, settled players 25% slower. */
export function playerK(base: number, rankedGames: number, newGames: number): number {
  return Math.round(base * (rankedGames < newGames ? 1.25 : 0.75))
}
/** One player's rating change (algorithm elo-2): team average Elo, times the player's own speed and the score gap. */
export function ratingChange(myAvg: number, theirAvg: number, won: boolean, k: number, margin: number): number {
  const d = roundHalfAway(k * margin * ((won ? 1 : 0) - expectedScore(myAvg, theirAvg)))
  return d === 0 ? 0 : d
}
export const clampRating = (r: number) => Math.min(3500, Math.max(100, r))

export const DIVISIONS = [
  { name: 'Rookie', min: -Infinity }, { name: 'Bronze', min: 1200 }, { name: 'Silver', min: 1400 },
  { name: 'Gold', min: 1600 }, { name: 'Platinum', min: 1800 }, { name: 'Diamond', min: 2000 },
] as const
export type Division = (typeof DIVISIONS)[number]['name']
export function divisionOf(rating: number): Division {
  let d: Division = 'Rookie'
  for (const x of DIVISIONS) if (rating >= x.min) d = x.name
  return d
}
