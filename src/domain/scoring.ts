import type { Team } from './types'
/** A game ends when a team reaches the target and leads by 2. */
export function isGameComplete(a: number, b: number, target: number): boolean {
  return Math.max(a, b) >= target && Math.abs(a - b) >= 2
}
export type ScoreCheck = { ok: true; a: number; b: number } | { ok: false; reason: string }
export function applyPoint(a: number, b: number, target: number, team: Team, delta: 1 | -1): ScoreCheck {
  const na = a + (team === 'A' ? delta : 0), nb = b + (team === 'B' ? delta : 0)
  if (na < 0 || nb < 0) return { ok: false, reason: 'Score cannot go below zero' }
  if (delta === 1 && isGameComplete(a, b, target)) return { ok: false, reason: 'The game is already won. Save the result or undo.' }
  return { ok: true, a: na, b: nb }
}
export function scoreStatus(a: number, b: number, target: number): string {
  if (isGameComplete(a, b, target)) return `${a > b ? 'Team A' : 'Team B'} wins ${Math.max(a, b)}–${Math.min(a, b)}`
  if (Math.max(a, b) >= target - 1 && a === b) return 'Tied: Slide 2'
  if (Math.max(a, b) >= target - 1) return `Game point ${a > b ? 'Team A' : 'Team B'}`
  return `To ${target} · Slide 2`
}

/**
 * A typed final score: is it a real finished game to this target, win by 2?
 * The winner has exactly the target and the loser 2 or more behind, or past the target by exactly 2 (a deuce game).
 */
export function finalScoreCheck(a: number, b: number, target: number): { ok: true } | { ok: false; reason: string } {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return { ok: false, reason: 'Type both scores as whole numbers.' }
  const hi = Math.max(a, b), lo = Math.min(a, b)
  if (hi < target) return { ok: false, reason: `Nobody has reached ${target} yet. The winner needs ${target}.` }
  if (hi - lo < 2) return { ok: false, reason: `A game to ${target} is won by 2, so ${hi}–${lo} is not finished.` }
  if (hi > target && hi - lo !== 2) return { ok: false, reason: `Past ${target}, a game ends as soon as a team leads by 2, so ${hi}–${lo} can't happen. Check the score.` }
  return { ok: true }
}
