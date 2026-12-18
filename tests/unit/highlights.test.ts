import { describe, expect, it } from 'vitest'
import { highlights, type HLMatch } from '@/domain/highlights'

const M = 60_000
const g = (id: string, a: number, b: number, start: number, mins: number, extra: Partial<HLMatch> = {}): HLMatch =>
  ({ id, status: 'completed', score_a: a, score_b: b, winning_team: a > b ? 'A' : 'B', assigned_at: start, started_at: start, ended_at: start + mins * M, ...extra })

describe('game highlights', () => {
  it('finds the longest, shortest, closest and biggest games and who won most', () => {
    const ms = [g('m1', 11, 9, 0, 14), g('m2', 3, 11, 20 * M, 8), g('m3', 12, 10, 40 * M, 22), g('m4', 11, 7, 70 * M, 600), g('m5', 0, 0, 0, 5, { status: 'cancelled', winning_team: null })]
    const ps = [
      { match_id: 'm1', player_id: 'ana', team: 'A' as const }, { match_id: 'm1', player_id: 'ben', team: 'B' as const },
      { match_id: 'm2', player_id: 'ana', team: 'B' as const }, { match_id: 'm2', player_id: 'ben', team: 'A' as const },
      { match_id: 'm3', player_id: 'ana', team: 'A' as const }, { match_id: 'm3', player_id: 'cai', team: 'B' as const },
      { match_id: 'm5', player_id: 'cai', team: 'A' as const },
    ]
    const h = highlights(ms, ps)
    expect(h.games).toBe(4)
    expect(h.points).toBe(20 + 14 + 22 + 18)
    // m4 was left open for 10 hours, so it has no time
    expect(h.longest).toEqual({ id: 'm3', min: 22 })
    expect(h.shortest).toEqual({ id: 'm2', min: 8 })
    expect(h.avg_min).toBe(Math.round((14 + 8 + 22) / 3))
    expect(h.closest?.margin).toBe(2)
    expect(h.closest?.id).toBe('m3')
    expect(h.biggest).toEqual({ id: 'm2', margin: 8 })
    expect(h.most_points).toEqual({ id: 'm3', points: 22 })
    expect(h.top).toEqual([{ player_id: 'ana', wins: 3, games: 3 }])
  })
  it('is empty with no finished games', () => {
    const h = highlights([], [])
    expect(h.games).toBe(0)
    expect(h.longest).toBeNull()
    expect(h.top).toEqual([])
  })
})
