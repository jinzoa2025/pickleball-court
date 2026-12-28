/** Club ratings. eloDelta (elo-1) and ratingChange (elo-2) are the older rules, kept for tests. Ranked games now use fixedPoints (pts-1). */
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

/** The numbers behind fixed points. Club settings can change each one. */
export interface PointRules { pts_win: number; pts_loss: number; pts_upset: number; pts_big_win: number; pts_tough_loss: number; pts_close_loss: number; upset_gap: number; big_win_by: number }
export const POINT_DEFAULTS: PointRules = { pts_win: 10, pts_loss: 8, pts_upset: 5, pts_big_win: 3, pts_tough_loss: 3, pts_close_loss: 2, upset_gap: 100, big_win_by: 6 }
export type PointPart = { k: 'win' | 'loss' | 'upset' | 'big_win' | 'tough_loss' | 'close_loss'; label: string; pts: number }
export const PART_LABEL: Record<PointPart['k'], string> = { win: 'Win', loss: 'Loss', upset: 'Upset win', big_win: 'Big win', tough_loss: 'Tough opponent', close_loss: 'Close game' }

/**
 * Fixed points (algorithm pts-1): a set amount for a win or a loss, plus named extras that stack.
 * The same for every player on a team, new or not. myAvg and theirAvg are the pairs' average ratings before the game.
 */
export function fixedPoints(myAvg: number, theirAvg: number, won: boolean, myScore: number, theirScore: number, rules: Partial<PointRules> = {}): { delta: number; parts: PointPart[] } {
  const r = { ...POINT_DEFAULTS, ...rules }
  const stronger = theirAvg - myAvg >= r.upset_gap
  const part = (k: PointPart['k'], pts: number): PointPart => ({ k, label: PART_LABEL[k], pts })
  const parts: PointPart[] = []
  if (won) {
    parts.push(part('win', r.pts_win))
    if (stronger && r.pts_upset) parts.push(part('upset', r.pts_upset))
    if (myScore - theirScore >= r.big_win_by && r.pts_big_win) parts.push(part('big_win', r.pts_big_win))
  } else {
    parts.push(part('loss', -r.pts_loss))
    if (stronger && r.pts_tough_loss) parts.push(part('tough_loss', r.pts_tough_loss))
    if (theirScore - myScore <= 2 && r.pts_close_loss) parts.push(part('close_loss', r.pts_close_loss))
  }
  // an extra never turns a loss into a gain
  const sum = parts.reduce((t, x) => t + x.pts, 0)
  return { delta: won ? sum : Math.min(0, sum), parts }
}
/** "Win +10 · Upset win +5 = +15" */
export function partsLine(parts: PointPart[], total?: number): string {
  const t = total ?? parts.reduce((s, x) => s + x.pts, 0)
  const sg = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`
  const body = parts.map(x => `${x.label} ${sg(x.pts)}`).join(' · ')
  return parts.length > 1 || t !== parts[0]?.pts ? `${body} = ${sg(t)}` : body
}

/**
 * Ranks: tiers from Rookie to Champion. Each tier between them has five divisions, V (lowest) to I,
 * and each division is 5 stars of 10 rating points, so a plain win is one star.
 */
export const DIVISIONS = [
  { name: 'Rookie', min: -Infinity }, { name: 'Bronze', min: 1100 }, { name: 'Silver', min: 1350 },
  { name: 'Gold', min: 1600 }, { name: 'Platinum', min: 1850 }, { name: 'Diamond', min: 2100 }, { name: 'Champion', min: 2350 },
] as const
export type Division = (typeof DIVISIONS)[number]['name']
export function divisionOf(rating: number): Division {
  let d: Division = 'Rookie'
  for (const x of DIVISIONS) if (rating >= x.min) d = x.name
  return d
}
export const STAR_POINTS = 10
export const DIV_POINTS = 50
export const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'] as const
export interface Rank { tier: Division; div: number; stars: number; label: string; next: string | null; toNext: number }
/** Where a rating sits: tier, division (5 to 1, or 0 for Rookie and Champion), stars in the division, and points to the next step. */
export function rankOf(rating: number): Rank {
  const tier = divisionOf(rating)
  const i = DIVISIONS.findIndex(d => d.name === tier)
  if (tier === 'Rookie') return { tier, div: 0, stars: 0, label: 'Rookie', next: 'Bronze V', toNext: DIVISIONS[1].min - rating }
  if (tier === 'Champion') {
    const stars = Math.floor((rating - DIVISIONS[i].min) / STAR_POINTS)
    return { tier, div: 0, stars, label: 'Champion', next: null, toNext: STAR_POINTS - ((rating - DIVISIONS[i].min) % STAR_POINTS) }
  }
  const into = rating - DIVISIONS[i].min
  const step = Math.min(4, Math.floor(into / DIV_POINTS))
  const div = 5 - step
  const stars = Math.floor((into - step * DIV_POINTS) / STAR_POINTS)
  const next = div > 1 ? `${tier} ${ROMAN[div - 1]}` : DIVISIONS[i + 1].name === 'Champion' ? 'Champion' : `${DIVISIONS[i + 1].name} V`
  return { tier, div, stars, label: `${tier} ${ROMAN[div]}`, next, toNext: DIV_POINTS - (into - step * DIV_POINTS) }
}
