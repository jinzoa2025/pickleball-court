/** Internal club Elo (algorithm elo-1). Mirrors app_private.elo_delta in SQL. */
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
