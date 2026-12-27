import { describe, expect, it } from 'vitest'
import { applyLocal, withPending } from '@/lib/outbox'

const st = () => ({
  live: {
    session: { id: 's1', config: {} },
    queue: [
      { player_id: 'a1', state: 'playing', eligible_since: 0, queue_order: 1, games_played: 0, bypass_count: 0, total_wait_seconds: 0, reserved_match_id: 'm1', checked_in_at: 0 },
      { player_id: 'a2', state: 'playing', eligible_since: 0, queue_order: 2, games_played: 0, bypass_count: 0, total_wait_seconds: 0, reserved_match_id: 'm1', checked_in_at: 0 },
      { player_id: 'b1', state: 'playing', eligible_since: 0, queue_order: 3, games_played: 0, bypass_count: 0, total_wait_seconds: 0, reserved_match_id: 'm1', checked_in_at: 0 },
      { player_id: 'b2', state: 'playing', eligible_since: 0, queue_order: 4, games_played: 0, bypass_count: 0, total_wait_seconds: 0, reserved_match_id: 'm1', checked_in_at: 0 },
      { player_id: 'w1', state: 'waiting', eligible_since: 0, queue_order: 5, games_played: 0, bypass_count: 0, total_wait_seconds: 0, reserved_match_id: null, checked_in_at: 0 },
    ],
    matches: [{ id: 'm1', status: 'in_progress', score_a: 9, score_b: 3, target_points: 11, version: 12, started_at: 1, ranked: 1 }],
    match_players: [{ match_id: 'm1', player_id: 'a1', team: 'A', active: 1 }, { match_id: 'm1', player_id: 'a2', team: 'A', active: 1 },
      { match_id: 'm1', player_id: 'b1', team: 'B', active: 1 }, { match_id: 'm1', player_id: 'b2', team: 'B', active: 1 }],
    courts: [], proposal: null,
  },
}) as any

describe('offline saving', () => {
  it('keeps score, finishes the game and puts the four back in line on this device', () => {
    let s = st()
    for (let i = 0; i < 2; i++) {
      const r = applyLocal(s, 'recordScore', { match_id: 'm1', team: 'A', delta: 1 }, 100)
      if (!('state' in r)) throw new Error(r.error)
      s = r.state
    }
    expect(s.live!.matches[0]).toMatchObject({ score_a: 11, score_b: 3, version: 14 })
    expect('error' in applyLocal(s, 'recordScore', { match_id: 'm1', team: 'A', delta: 1 }, 100)).toBe(true)
    const f = applyLocal(s, 'finalizeMatch', { match_id: 'm1' }, 200)
    if (!('state' in f)) throw new Error(f.error)
    expect(f.state.live!.matches[0]).toMatchObject({ status: 'completed', winning_team: 'A' })
    const q = f.state.live!.queue.filter((x: any) => x.state === 'waiting').sort((x: any, y: any) => x.queue_order - y.queue_order).map((x: any) => x.player_id)
    // the one who was waiting is still first, then the winners, then the other team
    expect(q.slice(0, 3)).toEqual(['w1', 'a1', 'a2'])
  })
  it('checks in, rests and checks out, and refuses to check out a player on court', () => {
    const s = st()
    const c = applyLocal(s, 'checkIn', { player_id: 'n1' }, 5)
    expect('state' in c && c.state.live!.queue.find((x: any) => x.player_id === 'n1')?.state).toBe('waiting')
    const r = applyLocal(s, 'setResting', { player_id: 'w1', resting: true }, 5)
    expect('state' in r && r.state.live!.queue.find((x: any) => x.player_id === 'w1')?.state).toBe('resting')
    expect('error' in applyLocal(s, 'checkOut', { player_id: 'a1' }, 5)).toBe(true)
    expect('error' in applyLocal(s, 'generateProposal', {}, 5)).toBe(true)
  })
  it('lays waiting changes over a fresh state from the server', () => {
    const s = withPending(st(), [{ name: 'recordScore', args: { match_id: 'm1', team: 'B', delta: 1 }, at: 1 }, { name: 'checkIn', args: { player_id: 'n2' }, at: 2 }])
    expect(s.live!.matches[0].score_b).toBe(4)
    expect(s.live!.queue.some(x => x.player_id === 'n2')).toBe(true)
  })
})
