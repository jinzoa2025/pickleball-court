import { courtState } from '@/pages/PublicBoard'
import { describe, expect, it } from 'vitest'
import { eloDelta, divisionOf, expectedScore, fixedPoints, marginFactor, partsLine, playerK, rankOf, ratingChange } from '@/domain/elo'
import { applyPoint, isGameComplete, scoreStatus } from '@/domain/scoring'
import { bypassedIds, pickQuartet, propose, redrawQuartet, type HistoryMatch, type MatchConfig, type QueueCandidate } from '@/domain/matchmaking'
import { mulberry32 } from '@/domain/rng'
import { csvCell, toCsv } from '@/domain/csv'
import { leaderboard } from '@/domain/stats'
import { DEFAULT_SETTINGS, phErrorFromMessage, type Gender } from '@/domain/types'

const cfg: MatchConfig = { ...DEFAULT_SETTINGS }
let clock = 1_000_000
const mk = (id: string, gender: Gender, rating = 1400, extra: Partial<QueueCandidate> = {}): QueueCandidate =>
  ({ id, name: id, gender, rating, eligible_since: clock++, games_played: 0, queue_order: clock, bypass_count: 0, ...extra })

describe('Elo', () => {
  it('gives +16 / -16 between equal teams with K=32', () => {
    expect(eloDelta(1500, 1500, true)).toBe(16)
    expect(eloDelta(1500, 1500, false)).toBe(-16)
  })
  it('gives the underdog +24 when 1500 beats 1700', () => {
    expect(eloDelta(1500, 1700, true)).toBe(24)
    expect(eloDelta(1700, 1500, false)).toBe(-24)
  })
  it('is zero sum and uses the logistic curve', () => {
    expect(expectedScore(1500, 1500)).toBeCloseTo(0.5)
    for (const [a, b] of [[1320, 1610], [1800, 1210], [1400, 1401]]) expect(eloDelta(a, b, true) + eloDelta(b, a, false)).toBe(0)
  })
  it('maps ratings to tiers', () => {
    expect([1099, 1100, 1349, 1350, 1600, 1850, 2100, 2350].map(divisionOf))
      .toEqual(['Warrior', 'Elite', 'Elite', 'Master', 'Grandmaster', 'Epic', 'Legend', 'Mythic'])
  })
  it('splits each tier into divisions V to I, with 5 stars of 10 points each', () => {
    expect(rankOf(1200)).toMatchObject({ label: 'Elite III', stars: 0, next: 'Elite II', toNext: 50 })
    expect(rankOf(1238)).toMatchObject({ label: 'Elite III', stars: 3, toNext: 12 })
    expect(rankOf(1349)).toMatchObject({ label: 'Elite I', stars: 4, next: 'Master V', toNext: 1 })
    expect(rankOf(2349)).toMatchObject({ label: 'Legend I', next: 'Mythic' })
    expect(rankOf(2377)).toMatchObject({ label: 'Mythic', stars: 2, next: null })
    expect(rankOf(1000)).toMatchObject({ label: 'Warrior', next: 'Elite V', toNext: 100 })
  })
  it('gives fixed points with named extras', () => {
    const big = fixedPoints(1200, 1320, true, 11, 3)
    expect(big.delta).toBe(18)
    expect(partsLine(big.parts, big.delta)).toBe('Win +10 · Upset win +5 · Big win +3 = +18')
    expect(fixedPoints(1300, 1200, true, 11, 9).delta).toBe(10)
    expect(fixedPoints(1200, 1320, false, 9, 11).delta).toBe(-3)
    expect(fixedPoints(1300, 1200, false, 2, 11).delta).toBe(-8)
    expect(fixedPoints(1300, 1200, false, 9, 11, { pts_loss: 1, pts_close_loss: 4 }).delta).toBe(0)
  })
})

describe('Scoring', () => {
  it('needs the target and a 2 point lead', () => {
    expect(isGameComplete(11, 9, 11)).toBe(true)
    expect(isGameComplete(11, 10, 11)).toBe(false)
    expect(isGameComplete(12, 10, 11)).toBe(true)
    expect(isGameComplete(15, 13, 15)).toBe(true)
  })
  it('never goes negative and stops after the game is won', () => {
    expect(applyPoint(0, 0, 11, 'A', -1).ok).toBe(false)
    expect(applyPoint(11, 5, 11, 'B', 1).ok).toBe(false)
    expect(applyPoint(11, 5, 11, 'A', -1)).toEqual({ ok: true, a: 10, b: 5 })
    expect(applyPoint(10, 10, 11, 'A', 1)).toEqual({ ok: true, a: 11, b: 10 })
    expect(scoreStatus(10, 10, 11)).toMatch(/slide 2/i)
  })
})

describe('Choosing the four players', () => {
  it('takes the longest waiting players for open doubles', () => {
    const ps = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => mk(id, 'male'))
    const q = pickQuartet(ps, 'open', 1)
    expect(q.ok && q.ids).toEqual(['a', 'b', 'c', 'd'])
  })
  it('puts a bypassed player first once they hit the limit', () => {
    const ps = ['a', 'b', 'c', 'd', 'e'].map(id => mk(id, 'male'))
    ps[4].bypass_count = 1
    const q = pickQuartet(ps, 'open', 1)
    expect(q.ok && q.ids).toEqual(['e', 'a', 'b', 'c'])
  })
  it('builds mixed teams from the earliest 2 men and 2 women', () => {
    const ps = [mk('m1', 'male'), mk('m2', 'male'), mk('m3', 'male'), mk('w1', 'female'), mk('u1', 'unspecified'), mk('w2', 'female')]
    const r = propose({ players: ps, format: 'mixed', mode: 'balanced', cfg, history: [], seed: 7 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(new Set(r.quartet)).toEqual(new Set(['m1', 'm2', 'w1', 'w2']))
    for (const team of [r.chosen.team_a, r.chosen.team_b]) expect(team.filter(id => id.startsWith('m'))).toHaveLength(1)
    expect(bypassedIds(ps, r.quartet, 'mixed', 1)).toEqual([])
  })
  it('explains why a format cannot run', () => {
    const r = pickQuartet([mk('m1', 'male'), mk('w1', 'female'), mk('u', 'unspecified'), mk('m2', 'male')], 'mixed', 1)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('Mixed doubles needs 2 men and 2 women waiting. 2 men and 1 woman waiting. 1 waiting with gender not set can only play open doubles.')
    expect(pickQuartet([mk('u1', 'unspecified'), mk('u2', 'unspecified'), mk('m', 'male'), mk('w', 'female')], 'mens', 1).ok).toBe(false)
  })
})

describe('Team split', () => {
  const four = () => [mk('a', 'male', 1800), mk('b', 'male', 1200), mk('c', 'male', 1600), mk('d', 'male', 1400)]
  it('is reproducible for the same seed', () => {
    const p = four()
    const x = propose({ players: p, format: 'open', mode: 'balanced', cfg, history: [], seed: 42 })
    const y = propose({ players: p, format: 'open', mode: 'balanced', cfg, history: [], seed: 42 })
    expect(x).toEqual(y)
  })
  it('only picks near-best splits in balanced mode', () => {
    const p = four()
    for (let seed = 0; seed < 30; seed++) {
      const r = propose({ players: p, format: 'open', mode: 'balanced', cfg, history: [], seed })
      if (!r.ok) throw new Error(r.reason)
      expect(r.chosen.cost).toBeLessThanOrEqual(r.best + 20)
      expect(r.chosen.gap).toBe(0) // 1800+1200 vs 1600+1400 is the only split within 20
    }
  })
  it('can pick any split in pure random mode', () => {
    const p = four()
    const seen = new Set<string>()
    for (let seed = 0; seed < 12; seed++) {
      const r = propose({ players: p, format: 'open', mode: 'pure_random', cfg, history: [], seed })
      if (r.ok) seen.add([...r.chosen.team_a].sort().join())
    }
    expect(seen.size).toBe(3)
  })
  it('penalises repeat partners (35) and opponents (8)', () => {
    const p = [mk('a', 'male'), mk('b', 'male'), mk('c', 'male'), mk('d', 'male')]
    const history: HistoryMatch[] = [{ id: 'm1', ended_at: 1, players: [{ player_id: 'a', team: 'A' }, { player_id: 'b', team: 'A' }, { player_id: 'c', team: 'B' }, { player_id: 'd', team: 'B' }] }]
    const r = propose({ players: p, format: 'open', mode: 'balanced', cfg, history, seed: 0 })
    if (!r.ok) throw new Error(r.reason)
    const ab = r.all.find(s => s.team_a.includes('b'))!
    expect(ab.partner_repeats).toBe(2)
    expect(ab.opponent_repeats).toBe(4)
    expect(ab.cost).toBe(2 * 35 + 4 * 8)
    const ac = r.all.find(s => s.team_a.includes('c'))!
    expect(ac.opponent_repeats).toBe(2)
    expect(ac.cost).toBe(16)
    expect(r.candidates.every(s => !s.team_a.includes('b'))).toBe(true)
  })
  it('Reshuffle changes partners even when one pairing is much fairer, and walks through all three', () => {
    const p = [mk('a', 'male', 1500), mk('b', 'male', 1100), mk('c', 'male', 1350), mk('d', 'male', 1250)]
    const shown: { team_a: string[]; team_b: string[] }[] = []
    const keys = new Set<string>()
    for (let press = 0; press < 3; press++) {
      const r = propose({ players: p, format: 'open', mode: 'balanced', cfg, history: [], seed: 7, avoid: shown.slice(0, 2) })
      if (!r.ok) throw new Error(r.reason)
      keys.add([[...r.chosen.team_a].sort().join(), [...r.chosen.team_b].sort().join()].sort().join('|'))
      shown.unshift(r.chosen)
    }
    expect(keys.size).toBe(3)
  })
  it('Shuffle prefers a different near-best pairing', () => {
    const p = [mk('a', 'male'), mk('b', 'male'), mk('c', 'male'), mk('d', 'male')]
    const first = propose({ players: p, format: 'open', mode: 'balanced', cfg, history: [], seed: 3 })
    if (!first.ok) throw new Error(first.reason)
    for (let seed = 0; seed < 10; seed++) {
      const next = propose({ players: p, format: 'open', mode: 'balanced', cfg, history: [], seed, avoid: first.chosen })
      if (!next.ok) throw new Error(next.reason)
      expect([...next.chosen.team_a].sort()).not.toEqual([...first.chosen.team_a].sort())
      expect([...next.chosen.team_a].sort()).not.toEqual([...first.chosen.team_b].sort())
    }
  })
})

/** Run a whole open-play night: 2 courts, each game takes 1 to 3 rounds, finished players rejoin at the back. */
function simulate(n: number, format: 'open' | 'mixed', women: number, games: number, seed: number, spread = 900) {
  const rnd = mulberry32(seed)
  let t = 0
  const ps: QueueCandidate[] = Array.from({ length: n }, (_, i) =>
    mk(`p${String(i).padStart(2, '0')}`, i < women ? 'female' : 'male', 1100 + Math.floor(rnd() * spread), { eligible_since: t++, queue_order: i }))
  const waiting = new Map(ps.map(p => [p.id, p]))
  const courts: { ids: string[]; until: number }[] = []
  const history: HistoryMatch[] = []
  const played = new Map(ps.map(p => [p.id, 0]))
  let maxBypass = 0, done = 0, now = 100
  while (done < games) {
    now += 1
    for (const c of courts.filter(c => c.until <= now)) {
      courts.splice(courts.indexOf(c), 1); done++
      for (const id of c.ids) { const p = ps.find(x => x.id === id)!; p.eligible_since = now * 1000 + done; p.games_played++; played.set(id, p.games_played); waiting.set(id, p) }
    }
    while (courts.length < 2) {
      const r = propose({ players: [...waiting.values()], format, mode: 'balanced', cfg, history, seed: Math.floor(rnd() * 1e9) })
      if (!r.ok) break
      for (const id of bypassedIds([...waiting.values()], r.quartet, format, cfg.max_bypasses)) {
        const p = waiting.get(id)!; p.bypass_count++; maxBypass = Math.max(maxBypass, p.bypass_count)
      }
      for (const id of r.quartet) { waiting.get(id)!.bypass_count = 0; waiting.delete(id) }
      history.push({ id: `g${history.length}`, ended_at: now, players: [...r.chosen.team_a.map(id => ({ player_id: id, team: 'A' as const })), ...r.chosen.team_b.map(id => ({ player_id: id, team: 'B' as const }))] })
      courts.push({ ids: r.quartet, until: now + 1 + Math.floor(rnd() * 3) })
    }
  }
  return { played: [...played.values()], maxBypass, history }
}

describe('Fair rotation over a whole night', () => {
  for (const n of [10, 13, 16, 20]) it(`keeps games within 2 of each other with ${n} players in open play`, () => {
    for (let seed = 1; seed <= 5; seed++) {
      const { played, maxBypass } = simulate(n, 'open', 0, 60, seed)
      expect(Math.max(...played) - Math.min(...played)).toBeLessThanOrEqual(2)
      expect(maxBypass).toBeLessThanOrEqual(1)
    }
  })
  it('rotates partners instead of repeating the same team', () => {
    // Equal ratings, so only the repeat penalties steer the draw. 60 games is a long night.
    for (const n of [13, 14, 15, 17, 20]) for (let seed = 1; seed <= 4; seed++) {
      const { history, played } = simulate(n, 'open', 0, 60, seed, 0)
      const pairs = new Map<string, number>()
      for (const m of history) for (const t of ['A', 'B'] as const) {
        const k = m.players.filter(p => p.team === t).map(p => p.player_id).sort().join('|')
        pairs.set(k, (pairs.get(k) ?? 0) + 1)
      }
      expect(Math.max(...pairs.values())).toBeLessThanOrEqual(4)
      expect(Math.max(...played) - Math.min(...played)).toBeLessThanOrEqual(2)
    }
  })
  it('stays fair within each gender for mixed doubles', () => {
    const { played } = simulate(16, 'mixed', 8, 60, 4)
    const w = played.slice(0, 8), m = played.slice(8)
    expect(Math.max(...w) - Math.min(...w)).toBeLessThanOrEqual(2)
    expect(Math.max(...m) - Math.min(...m)).toBeLessThanOrEqual(2)
  })
})

describe('CSV export', () => {
  it('neutralises spreadsheet formulas and quotes', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(csvCell('+1')).toBe("'+1")
    expect(csvCell('-2')).toBe("'-2")
    expect(csvCell('@cmd')).toBe("'@cmd")
    expect(csvCell('a,"b"')).toBe('"a,""b"""')
    expect(toCsv(['n'], [['x'], [null]])).toBe('n\r\nx\r\n\r\n')
  })
})

describe('Errors', () => {
  it('reads the server error prefix', () => {
    const e = phErrorFromMessage('PH_STALE: Someone changed this match. Refresh and try again.')
    expect(e.code).toBe('PH_STALE')
    expect(e.message).toMatch(/Refresh/)
    expect(phErrorFromMessage('Failed to fetch').code).toBe('PH_NETWORK')
  })
})

describe('scoreboard court state', () => {
  const m = (a: number, b: number) => ({ score_a: a, score_b: b, status: 'in_progress', team_a: [], team_b: [] })
  it('shows game point one point away, a winner at 11 by 2, and nothing at deuce', () => {
    expect(courtState(m(10, 7), 11)).toEqual({ winner: null, point: 'A' })
    expect(courtState(m(11, 4), 11)).toEqual({ winner: 'A', point: null })
    expect(courtState(m(10, 10), 11)).toEqual({ winner: null, point: null })
    expect(courtState(m(11, 10), 11)).toEqual({ winner: null, point: 'A' })
    expect(courtState(m(10, 12), 11)).toEqual({ winner: 'B', point: null })
    expect(courtState(m(3, 2), 11)).toEqual({ winner: null, point: null })
  })
})

describe('fair order after a rest or a game', () => {
  it('never lets someone who just came off court jump ahead of a player who was already waiting', () => {
    const t0 = 5_000_000, later = t0 + 12 * 60_000
    // the replay of a real night: Christian waited, Shiela had just finished and had played fewer games
    const players: QueueCandidate[] = [
      { id: 'nikki', name: 'nikki', gender: 'female', rating: 1260, eligible_since: t0, games_played: 3, queue_order: 1, bypass_count: 0 },
      { id: 'andrew', name: 'andrew', gender: 'male', rating: 1180, eligible_since: t0, games_played: 2, queue_order: 2, bypass_count: 0 },
      { id: 'christian', name: 'christian', gender: 'male', rating: 1190, eligible_since: t0, games_played: 3, queue_order: 3, bypass_count: 0 },
      { id: 'jess', name: 'jess', gender: 'female', rating: 1230, eligible_since: later, games_played: 4, queue_order: 4, bypass_count: 0 },
      { id: 'junnil', name: 'junnil', gender: 'male', rating: 1200, eligible_since: later, games_played: 4, queue_order: 5, bypass_count: 0 },
      { id: 'ivy', name: 'ivy', gender: 'female', rating: 1170, eligible_since: later, games_played: 3, queue_order: 6, bypass_count: 0 },
      { id: 'shiela', name: 'shiela', gender: 'female', rating: 1185, eligible_since: later, games_played: 2, queue_order: 7, bypass_count: 0 },
    ]
    const history: HistoryMatch[] = [
      { id: 'h1', ended_at: later, players: [{ player_id: 'christian', team: 'A' }, { player_id: 'nikki', team: 'A' }, { player_id: 'andrew', team: 'B' }, { player_id: 'shiela', team: 'B' }] },
    ]
    for (let seed = 1; seed < 60; seed++) {
      const r = propose({ players, format: 'open', mode: 'balanced', cfg: { ...cfg, lookahead: 4 }, history, seed })
      expect(r.ok).toBe(true)
      if (!r.ok) continue
      const ids = [...r.chosen.team_a, ...r.chosen.team_b]
      // the three who were waiting always play
      expect(ids).toEqual(expect.arrayContaining(['nikki', 'andrew', 'christian']))
    }
  })
})

describe('Players back from a rest', () => {
  it('join the back of the line and never play game after game while others wait', () => {
    const names = ['Nikki', 'Junnil', 'Ivy', 'Jess', 'Chris', 'Mark', 'Shiela', 'Andrew']
    const ps = names.map((n, i) => ({ id: n, name: n, gender: (['Nikki', 'Ivy', 'Shiela'].includes(n) ? 'female' : 'male') as Gender, rating: 1200 + (i * 37) % 200,
      eligible_since: i * 1000, games_played: 0, queue_order: i, bypass_count: 0, resting: n === 'Shiela' || n === 'Andrew' }))
    const history: HistoryMatch[] = []
    let t = 0, seq = 10
    for (let game = 1; game <= 16; game++) {
      if (game === 4) for (const p of ps) if (p.resting) Object.assign(p, { resting: false, eligible_since: t, queue_order: seq++, bypass_count: 0 })
      const waiting = ps.filter(p => !p.resting)
      const r = propose({ players: waiting, format: 'open', mode: 'balanced', cfg, history, seed: game })
      if (!r.ok) throw new Error(r.reason)
      const ids = [...r.chosen.team_a, ...r.chosen.team_b]
      const skipped = bypassedIds(waiting, ids, 'open', cfg.max_bypasses)
      for (const p of waiting) if (skipped.includes(p.id)) p.bypass_count++
      t += 15 * 60_000
      for (const p of ps) if (ids.includes(p.id)) Object.assign(p, { games_played: p.games_played + 1, eligible_since: t, queue_order: seq++, bypass_count: 0 })
      history.push({ id: `m${game}`, ended_at: t, players: [...r.chosen.team_a.map(id => ({ player_id: id, team: 'A' as const })), ...r.chosen.team_b.map(id => ({ player_id: id, team: 'B' as const }))] })
    }
    for (const n of ['Shiela', 'Andrew']) {
      let run = 0, best = 0
      for (const h of history) { run = h.players.some(x => x.player_id === n) ? run + 1 : 0; best = Math.max(best, run) }
      expect(best).toBeLessThanOrEqual(2)
    }
    // the three games they missed while resting are not made up by skipping others
    expect(ps.find(p => p.id === 'Shiela')!.games_played).toBeLessThan(ps.find(p => p.id === 'Ivy')!.games_played)
  })
  it('mixes the groups with 8 players on 1 court and keeps games even', () => {
    const names = ['Nikki', 'Junnil', 'Ivy', 'Jess', 'Chris', 'Mark', 'Shiela', 'Andrew']
    const ps = names.map((n, i) => ({ id: n, name: n, gender: (['Nikki', 'Ivy', 'Shiela'].includes(n) ? 'female' : 'male') as Gender, rating: 1200 + (i * 37) % 200,
      eligible_since: i * 1000, games_played: 0, queue_order: i, bypass_count: 0 }))
    const history: HistoryMatch[] = []
    let t = 0, seq = 10
    for (let game = 1; game <= 20; game++) {
      const r = propose({ players: ps, format: 'open', mode: 'balanced', cfg, history, seed: game })
      if (!r.ok) throw new Error(r.reason)
      const ids = [...r.chosen.team_a, ...r.chosen.team_b]
      const skipped = bypassedIds(ps, ids, 'open', cfg.max_bypasses)
      for (const p of ps) if (skipped.includes(p.id)) p.bypass_count++
      t += 15 * 60_000
      for (const p of ps) if (ids.includes(p.id)) Object.assign(p, { games_played: p.games_played + 1, eligible_since: t, queue_order: seq++, bypass_count: 0 })
      history.push({ id: `m${game}`, ended_at: t, players: [...r.chosen.team_a.map(id => ({ player_id: id, team: 'A' as const })), ...r.chosen.team_b.map(id => ({ player_id: id, team: 'B' as const }))] })
    }
    const groups = history.map(h => h.players.map(x => x.player_id).sort().join())
    // the same four never play two of their games back to back
    for (let i = 2; i < groups.length; i++) expect(groups[i]).not.toBe(groups[i - 2])
    const games = ps.map(p => p.games_played)
    expect(Math.max(...games) - Math.min(...games)).toBeLessThanOrEqual(1)
    for (const n of names) {
      let play = 0, sit = 0, bestPlay = 0, bestSit = 0
      for (const h of history) {
        const on = h.players.some(x => x.player_id === n)
        play = on ? play + 1 : 0; sit = on ? 0 : sit + 1
        bestPlay = Math.max(bestPlay, play); bestSit = Math.max(bestSit, sit)
      }
      expect(bestPlay).toBeLessThanOrEqual(2)
      expect(bestSit).toBeLessThanOrEqual(2)
    }
  })
})

describe('Re-draw names', () => {
  const t = 5_000_000
  it('picks another four only from players level in line', () => {
    const ps = Array.from({ length: 10 }, (_, i) => mk(`p${i}`, 'male', 1400, { eligible_since: t + i, queue_order: i }))
    const later = mk('late', 'male', 1400, { eligible_since: t + 3_600_000, queue_order: 99 })
    const seen = new Set<string>()
    for (let seed = 1; seed < 30; seed++) {
      const r = redrawQuartet([...ps, later], 'open', 1, seed, [['p0', 'p1', 'p2', 'p3']])!
      expect(r.ids).toHaveLength(4)
      expect(r.ids).not.toContain('late')
      expect(r.ids.slice().sort()).not.toEqual(['p0', 'p1', 'p2', 'p3'])
      r.ids.forEach(id => seen.add(id))
    }
    expect(seen.size).toBeGreaterThan(4)
  })
  it('says no when nobody else waited as long', () => {
    const ps = [0, 1, 2, 3].map(i => mk(`a${i}`, 'male', 1400, { eligible_since: t + i }))
    const others = [0, 1, 2].map(i => mk(`b${i}`, 'male', 1400, { eligible_since: t + 3_600_000 + i }))
    expect(redrawQuartet([...ps, ...others], 'open', 1, 7)).toBeNull()
  })
  it('keeps players who already played less', () => {
    const fresh = [0, 1].map(i => mk(`f${i}`, 'male', 1400, { eligible_since: t + i, games_played: 0 }))
    const rest = Array.from({ length: 6 }, (_, i) => mk(`r${i}`, 'male', 1400, { eligible_since: t + 10 + i, games_played: 1 }))
    for (let seed = 1; seed < 15; seed++) {
      const r = redrawQuartet([...fresh, ...rest], 'open', 1, seed)!
      expect(r.ids).toEqual(expect.arrayContaining(['f0', 'f1']))
    }
  })
  it('keeps one man and one woman per team in mixed', () => {
    const men = Array.from({ length: 4 }, (_, i) => mk(`m${i}`, 'male', 1400, { eligible_since: t + i }))
    const women = Array.from({ length: 4 }, (_, i) => mk(`w${i}`, 'female', 1400, { eligible_since: t + 10 + i }))
    const r = redrawQuartet([...men, ...women], 'mixed', 1, 3)!
    expect(r.ids.filter(id => id.startsWith('m'))).toHaveLength(2)
    expect(r.ids.filter(id => id.startsWith('w'))).toHaveLength(2)
  })
})

describe('Rating rules (elo-2)', () => {
  it('counts the score gap with a cap', () => {
    expect(marginFactor(11, 9, 11)).toBe(0.75)
    expect(marginFactor(13, 11, 11)).toBe(0.75)
    expect(marginFactor(11, 0, 11)).toBe(1.25)
    expect(marginFactor(21, 0, 21)).toBe(1.25)
    expect(marginFactor(11, 4, 11)).toBeCloseTo(1.028, 2)
  })
  it('moves new players faster and settled players steadier', () => {
    expect(playerK(32, 0, 10)).toBe(40)
    expect(playerK(32, 9, 10)).toBe(40)
    expect(playerK(32, 10, 10)).toBe(24)
  })
  it('gives a settled player +9 for a close even win and +15 for a shutout', () => {
    expect(ratingChange(1400, 1400, true, 24, marginFactor(11, 9, 11))).toBe(9)
    expect(ratingChange(1400, 1400, true, 24, marginFactor(11, 0, 11))).toBe(15)
    expect(ratingChange(1400, 1400, false, 24, marginFactor(11, 0, 11))).toBe(-15)
  })
})

import { nameMatch } from '../../src/domain/names'
import { streakOf } from '../../src/domain/streak'
import { levelRating } from '../../src/domain/types'
describe('Name match at the QR code', () => {
  it('finds the same name in any order or case', () => {
    expect(nameMatch('Nikki Baclayo', 'nikki baclayo')).toBe(2)
    expect(nameMatch('Patan, Chon', 'Chon Patan')).toBe(2)
    expect(nameMatch('José Cruz', 'Jose Cruz')).toBe(2)
  })
  it('finds a close name, and not a different one', () => {
    expect(nameMatch('Nikki Baclayo', 'Nikki')).toBe(1)
    expect(nameMatch('Nikki Baclayo', 'Niki Baclayo')).toBe(1)
    expect(nameMatch('Nikki Baclayo', 'Arnel Laurena')).toBe(0)
  })
})
describe('Streaks and levels', () => {
  it('counts the run at the end, two or more', () => {
    expect(streakOf([true, true, true, false])).toEqual({ kind: 'win', count: 3 })
    expect(streakOf([false, false, true])).toEqual({ kind: 'loss', count: 2 })
    expect(streakOf([true, false])).toBeNull()
    expect(streakOf([])).toBeNull()
  })
  it('starts new players at Beginner, with Novice between', () => {
    expect(levelRating(DEFAULT_SETTINGS, undefined)).toBe(1200)
    expect(levelRating(DEFAULT_SETTINGS, 'novice')).toBe(1300)
    expect(levelRating(DEFAULT_SETTINGS, 'intermediate')).toBe(1400)
    expect(levelRating(DEFAULT_SETTINGS, 'advanced')).toBe(1600)
  })
})

describe('always pair in the draw', () => {
  const mk = (id: string, gender: 'male' | 'female', i: number) => ({ id, name: id, gender, rating: 1500, eligible_since: i * 120_000, games_played: 0, queue_order: i, bypass_count: 0 })
  it('lets the single player wait when the pair does not fit, and keeps the pair at the front', async () => {
    const { pickWithPairs, pairMap } = await import('@/domain/matchmaking')
    const ps = [mk('x', 'male', 0), mk('y', 'male', 1), mk('a', 'female', 2), mk('z', 'male', 3), mk('b', 'female', 4)]
    const r = pickWithPairs(ps, 'open', 2, pairMap([['a', 'b']]))
    expect(r?.ok && [...r.ids].sort()).toEqual(['a', 'b', 'x', 'y'])
  })
  it('pairs a man and a woman in mixed, and ignores a same-gender pair there', async () => {
    const { pickWithPairs, pairMap } = await import('@/domain/matchmaking')
    const ps = [mk('m1', 'male', 0), mk('f1', 'female', 1), mk('m2', 'male', 2), mk('f2', 'female', 3), mk('m3', 'male', 4), mk('f3', 'female', 5)]
    const r = pickWithPairs(ps, 'mixed', 2, pairMap([['m1', 'f3']]))
    expect(r?.ok && [...r.ids].sort()).toEqual(['f1', 'f3', 'm1', 'm2'])
    expect(pickWithPairs(ps, 'mixed', 2, pairMap([['m1', 'm3']]))).toBeNull()
  })
})

describe('Rankings ties', () => {
  const pl = (id: string, name: string, rating: number) => ({ id, display_name: name, current_rating: rating, gender: 'male', archived_at: null }) as any
  const game = (id: string, a: string[], b: string[], sa: number, sb: number) => ({
    match: { id, status: 'completed', ranked: 1, format: 'open_doubles', winning_team: sa > sb ? 'A' : 'B', score_a: sa, score_b: sb, ended_at: '2026-12-18T10:00:00Z' },
    players: [...a.map(p => ({ player_id: p, team: 'A' })), ...b.map(p => ({ player_id: p, team: 'B' }))],
  }) as any
  it('breaks a rating tie by point difference, and shares a place only when that is equal too', () => {
    const players = [pl('z1', 'Mica', 1244), pl('a9', 'Nikki', 1244), pl('m5', 'Leo', 1230), pl('q2', 'Ana', 1230), pl('k3', 'Ben', 1230), pl('r7', 'Cy', 1100)]
    const results = [
      game('g1', ['z1', 'm5'], ['q2', 'r7'], 11, 4),  // Mica +7, Leo +7, Ana -7, Cy -7
      game('g2', ['a9', 'k3'], ['q2', 'r7'], 11, 9),  // Nikki +2, Ben +2, Ana -2, Cy -2
      game('g3', ['k3', 'q2'], ['m5', 'r7'], 11, 6),  // Ben +5, Ana +5, Leo -5, Cy -5
    ]
    const b = leaderboard(players, results, [], { minGames: 10 })
    // Mica +7 beats Nikki +2. At 1230: Ben +7, Leo +2, Ana -4
    expect(b.ranked.map(r => [r.player.display_name, r.rank, r.diff])).toEqual([
      ['Mica', 1, 7], ['Nikki', 2, 2], ['Ben', 3, 7], ['Leo', 4, 2], ['Ana', 5, -4], ['Cy', 6, -14]])
  })
  it('counts points scored and given up for each player', () => {
    const players = [pl('z1', 'Mica', 1244), pl('m5', 'Leo', 1230), pl('q2', 'Ana', 1230), pl('r7', 'Cy', 1100)]
    const b = leaderboard(players, [game('g1', ['z1', 'm5'], ['q2', 'r7'], 11, 4), game('g2', ['q2', 'z1'], ['m5', 'r7'], 9, 11)], [], { minGames: 10 })
    const by = Object.fromEntries(b.ranked.map(r => [r.player.display_name, [r.pf, r.pa, r.diff]]))
    expect(by).toEqual({ Mica: [20, 15, 5], Leo: [22, 13, 9], Ana: [13, 22, -9], Cy: [15, 20, -5] })
  })
  it('shares a place when rating and point difference are both equal', () => {
    const players = [pl('z1', 'Mica', 1244), pl('a9', 'Nikki', 1244), pl('m5', 'Leo', 1200), pl('q2', 'Ana', 1200)]
    const b = leaderboard(players, [game('g1', ['z1', 'a9'], ['m5', 'q2'], 11, 5)], [], { minGames: 10 })
    expect(b.ranked.map(r => [r.player.display_name, r.rank])).toEqual([['Mica', 1], ['Nikki', 1], ['Ana', 3], ['Leo', 3]])
  })
})

describe('winners vs winners', () => {
  const mk = (id: string, i: number, extra: Partial<QueueCandidate> = {}): QueueCandidate => ({ id, name: id, gender: 'male', rating: 1400, eligible_since: i * 1000, games_played: 1, queue_order: i, bypass_count: 0, ...extra })
  const res = (list: [string, boolean, string, string][]) => new Map(list.map(([id, won, partner, match]) => [id, { won, partner, match }]))
  const base = { format: 'open' as const, mode: 'balanced' as const, cfg: { ...cfg, winners: true }, history: [], seed: 3 }
  // court 1: w1+w2 beat l1+l2; court 2: w3+w4 beat l3+l4
  const results = res([['w1', true, 'w2', 'c1'], ['w2', true, 'w1', 'c1'], ['l1', false, 'l2', 'c1'], ['l2', false, 'l1', 'c1'],
    ['w3', true, 'w4', 'c2'], ['w4', true, 'w3', 'c2'], ['l3', false, 'l4', 'c2'], ['l4', false, 'l3', 'c2']])
  const line = ['w1', 'w2', 'l1', 'l2', 'w3', 'w4', 'l3', 'l4'].map((id, i) => mk(id, i))

  it('draws the winning teams against each other, partners kept', () => {
    const r = propose({ ...base, players: line, results })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect([...r.quartet].sort()).toEqual(['w1', 'w2', 'w3', 'w4'])
    expect([r.chosen.team_a, r.chosen.team_b].map(t => [...t].sort().join())).toEqual(expect.arrayContaining(['w1,w2', 'w3,w4']))
    expect(r.rule).toMatch(/winners play winners/)
  })
  it('gives new partners when keep teams is off, and still only winners', () => {
    const r = propose({ ...base, cfg: { ...base.cfg, winners_keep_teams: false }, players: line, results, seed: 0 })
    expect(r.ok && [...r.quartet].sort()).toEqual(['w1', 'w2', 'w3', 'w4'])
  })
  it('lets losers play when not enough winners wait, so no court stands empty', () => {
    const ps = ['w1', 'w2', 'l1', 'l2', 'l3', 'l4'].map((id, i) => mk(id, i))
    const r = propose({ ...base, players: ps, results, moreComing: true })
    expect(r.ok && [...r.quartet].sort()).toEqual(['l1', 'l2', 'l3', 'l4'])
    expect(r.ok && r.rule).toMatch(/losers play losers/)
  })
  it('lets players who have not played yet fill in', () => {
    const ps = [mk('w1', 0), mk('w2', 1), mk('l1', 2), mk('l2', 3), mk('n1', 4, { games_played: 0 }), mk('n2', 5, { games_played: 0 })]
    const r = propose({ ...base, players: ps, results, moreComing: true })
    expect(r.ok && [...r.quartet].sort()).toEqual(['n1', 'n2', 'w1', 'w2'])
  })
  it('waits for the game on court when neither group has four, and mixes when nothing is on court', () => {
    const ps = ['w1', 'w2', 'l1', 'l2'].map((id, i) => mk(id, i))
    const wait = propose({ ...base, players: ps, results, moreComing: true })
    expect(wait.ok).toBe(false)
    expect(!wait.ok && wait.wait).toBe(true)
    const history = [{ id: 'c1', ended_at: 1, players: [{ player_id: 'w1', team: 'A' as const }, { player_id: 'w2', team: 'A' as const }, { player_id: 'l1', team: 'B' as const }, { player_id: 'l2', team: 'B' as const }] }]
    const mix = propose({ ...base, history, players: ps, results, moreComing: false })
    expect(mix.ok && mix.rule).toMatch(/mixed/)
    // mixing never puts the same two teams back against each other: the old partners are split
    if (mix.ok) expect([mix.chosen.team_a, mix.chosen.team_b].map(t => [...t].sort().join())).not.toContain('w1,w2')
  })
  it('a player passed over too often plays next whatever their group', () => {
    const ps = [mk('w1', 0, { bypass_count: 1 }), mk('l1', 1), mk('l2', 2), mk('l3', 3), mk('l4', 4)]
    const r = propose({ ...base, players: ps, results, moreComing: true })
    expect(r.ok && r.quartet).toContain('w1')
  })
  it('keeps a set pair together inside winners vs winners', () => {
    const r = propose({ ...base, cfg: { ...base.cfg, pairs: [['w1', 'w3']] }, players: line, results })
    expect(r.ok).toBe(true)
    if (r.ok) expect([r.chosen.team_a, r.chosen.team_b].find(t => t.includes('w1'))).toContain('w3')
  })
})

describe('DUPR results file', () => {
  it('keeps ranked doubles where all four have a DUPR ID, and lists who is missing one', async () => {
    const { duprFile } = await import('@/domain/dupr')
    const ids = { a1: 'AAAA11', a2: 'BBBB22', b1: 'CCCC33', b2: 'DDDD44' }
    const g = (id: string, a: string[], b: string[], extra = {}) => ({ id, ended_at: Date.UTC(2026, 11, 27, 4), ranked: true, score_a: 11, score_b: 7, a, b, ...extra })
    const f = duprFile([g('m1', ['a1', 'a2'], ['b1', 'b2']), g('m2', ['a1', 'x'], ['b1', 'b2']), g('m3', ['a1', 'a2'], ['b1', 'b2'], { ranked: false })],
      id => id.toUpperCase(), ids, { tz: 'Asia/Manila', event: 'Thursday open play' })
    expect(f.ready).toBe(1)
    expect(f.rows[0]).toEqual(['D', 'SIDEOUT', 'Thursday open play', '2026-12-27', 'A1', 'AAAA11', 'A2', 'BBBB22', 'B1', 'CCCC33', 'B2', 'DDDD44', 11, 7])
    expect(f.skipped).toBe(1)
    expect(f.missing).toEqual([{ id: 'x', games: 1 }])
    expect(duprFile([g('m3', ['a1', 'a2'], ['b1', 'b2'], { ranked: false })], id => id, ids, { event: 'x', casual: true }).ready).toBe(1)
  })
})

describe('best partners and toughest opponents', () => {
  it('puts winning partners first and the opponents you lose to first', async () => {
    const { bestPartners, toughest } = await import('@/domain/stats')
    const partners = [{ id: 'nikki', games: 3, wins: 1, losses: 2 }, { id: 'junnil', games: 2, wins: 2, losses: 0 }, { id: 'mica', games: 2, wins: 2, losses: 0 }, { id: 'banj', games: 2, wins: 0, losses: 2 }]
    expect(bestPartners(partners).map(x => x.id)).toEqual(['junnil', 'mica', 'nikki', 'banj'])
    const opps = [{ id: 'nikki', games: 4, wins: 3, losses: 1 }, { id: 'banj', games: 4, wins: 3, losses: 1 }, { id: 'junnil', games: 5, wins: 2, losses: 3 }, { id: 'mica', games: 5, wins: 2, losses: 3 }]
    expect(toughest(opps).map(x => x.id)).toEqual(['junnil', 'mica', 'banj', 'nikki'])
  })
})
