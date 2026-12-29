import { describe, expect, it } from 'vitest'
import { applyGame, replayStars, starRank, START, type StarState } from '../../src/domain/stars'

const W = { won: true, upset: false, close: false }, L = { won: false, upset: false, close: false }
const run = (s: StarState, games: typeof W[]) => games.reduce((p, g) => applyGame(p, g).state, s)
const wins = (n: number) => Array.from({ length: n }, () => W)

describe('star ranks', () => {
  it('starts at Warrior III with no stars, 5 stars to a division', () => {
    expect(starRank(START)).toMatchObject({ label: 'Warrior III', stars: 0, need: 5, next: 'Warrior II', score: 0 })
  })
  it('needs one more win after full stars to move up, starting with 1 star', () => {
    expect(starRank(run(START, wins(5)))).toMatchObject({ label: 'Warrior III', stars: 5 })
    expect(starRank(run(START, wins(6)))).toMatchObject({ label: 'Warrior II', stars: 1 })
  })
  it('Elite II at 4 of 5, two wins reach Elite I with 1 star', () => {
    expect(starRank(run({ t: 1, d: 2, s: 4 }, [W, W]))).toMatchObject({ label: 'Elite I', stars: 1, need: 5 })
  })
  it('a close loss keeps the star', () => {
    expect(applyGame({ t: 2, d: 4, s: 0 }, { won: false, upset: false, close: true })).toEqual({ state: { t: 2, d: 4, s: 0 }, delta: 0 })
  })
  it('a loss at 0 stars drops a division but never a tier', () => {
    expect(starRank(applyGame({ t: 1, d: 2, s: 0 }, L).state)).toMatchObject({ label: 'Elite III', stars: 4 })
    expect(starRank(applyGame({ t: 1, d: 3, s: 0 }, L).state)).toMatchObject({ label: 'Elite III', stars: 0 })
    expect(starRank(applyGame(START, L).state).label).toBe('Warrior III')
  })
  it('an upset win gives a bonus star, one step at a time', () => {
    const r = applyGame({ t: 0, d: 2, s: 1 }, { won: true, upset: true, close: false })
    expect(r.delta).toBe(2)
    expect(starRank(r.state)).toMatchObject({ label: 'Warrior II', stars: 3 })
    expect(starRank(applyGame({ t: 0, d: 2, s: 5 }, { won: true, upset: true, close: false }).state)).toMatchObject({ label: 'Warrior I', stars: 2 })
  })
  it('Legend I full moves to Mythic, which keeps counting', () => {
    expect(starRank(run({ t: 5, d: 1, s: 5 }, [W, W, W]))).toMatchObject({ label: 'Mythic', stars: 3, next: null })
  })
  it('replays games in order and ranks higher tiers above', () => {
    const g = (id: string, winner: 'A' | 'B', a = 11, b = 5, ra = 1200, rb = 1200) => ({ id, winner, score_a: a, score_b: b,
      players: [{ player_id: 'x', team: 'A' as const, rating_before: ra }, { player_id: 'y', team: 'B' as const, rating_before: rb }] })
    const r = replayStars([g('1', 'A'), g('2', 'A'), g('3', 'B', 9, 11), g('4', 'A', 11, 9, 1100, 1300)], 100)
    // x: win, win, close loss (star kept), then an upset win over a stronger pair: 4 stars
    expect(r.ranks.get('x')).toMatchObject({ label: 'Warrior III', stars: 4 })
    expect(r.deltas.get('4:x')).toBe(2)
    expect(r.deltas.get('3:x')).toBe(0)
    expect(r.deltas.get('3:y')).toBe(1)
    expect(r.ranks.get('x')!.score).toBeGreaterThan(r.ranks.get('y')!.score)
  })
})
