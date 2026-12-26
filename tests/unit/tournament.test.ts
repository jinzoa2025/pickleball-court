import { describe, expect, it } from 'vitest'
import {
  bracketMatches, champion, knockoutSeeds, newTournament, phase, resolve, roundName, roundRobin, scoreBlock, seedOrder, setupProblem, snakeGroups, standings,
  startKnockout, undoKnockout, type TData, type TSetup,
} from '@/domain/tournament'

const teams = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, name: `Team ${i + 1}` }))
const setup = (over: Partial<TSetup> = {}): TSetup => ({ format: 'single', target: 11, groups: 1, advance: 2, reset: true, teams: teams(8), ...over })
/** Plays every ready game, the lower seed number (earlier team) winning 11 to 5, until nothing is left. */
function playAll(d: TData, pick: (a: string, b: string) => boolean = (a, b) => Number(a.slice(1)) < Number(b.slice(1))): TData {
  for (let guard = 0; guard < 500; guard++) {
    const r = resolve(d)
    const m = d.matches.find(x => r.get(x.id)!.status === 'ready')
    if (!m) return d
    const x = r.get(m.id)!
    m.score = pick(x.a!, x.b!) ? [11, 5] : [5, 11]
  }
  throw new Error('did not finish')
}

describe('round robin', () => {
  it('has every team meet every other team once, and nobody plays twice in a round', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8]) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`)
      const rounds = roundRobin(ids)
      const seen = new Set<string>()
      for (const r of rounds) {
        const inRound = r.flat()
        expect(new Set(inRound).size).toBe(inRound.length)
        for (const [a, b] of r) seen.add([a, b].sort().join('|'))
      }
      expect(seen.size).toBe((n * (n - 1)) / 2)
    }
  })
  it('splits teams into groups by snake order', () => {
    expect(snakeGroups(['1', '2', '3', '4', '5', '6'], 2)).toEqual({ 1: 'A', 2: 'B', 3: 'B', 4: 'A', 5: 'A', 6: 'B' })
  })
  it('ranks by wins, then the game between two level teams, then point difference', () => {
    const d = newTournament(setup({ format: 'round_robin', teams: teams(3) }))
    // t1 beats t2 11-9, t2 beats t3 11-0, t3 beats t1 11-9: all 1 win, so point difference decides
    const set = (a: string, b: string, s: [number, number]) => {
      const m = d.matches.find(x => [x.a, x.b].map(y => (y as { team: string }).team).sort().join() === [a, b].sort().join())!
      m.score = (m.a as { team: string }).team === a ? s : [s[1], s[0]]
    }
    set('t1', 't2', [11, 9]); set('t2', 't3', [11, 0]); set('t3', 't1', [11, 9])
    const s = standings(d, 'A')
    expect(s.map(x => x.team)).toEqual(['t2', 't1', 't3'])
    expect(s[0]).toMatchObject({ w: 1, l: 1, pf: 20, pa: 11, diff: 9 })
    expect(phase(d)).toBe('done')
    expect(champion(d)).toBe('t2')
  })
  it('puts the winner of the game between them first when two teams are level on wins', () => {
    const d = newTournament(setup({ format: 'round_robin', teams: teams(4) }))
    // t1 and t2 both 2-1; t2 won their game but t1 has the bigger point difference
    const res: Record<string, [string, number, number]> = { 't1|t2': ['t2', 11, 10], 't1|t3': ['t1', 11, 0], 't1|t4': ['t1', 11, 0], 't2|t3': ['t3', 11, 9], 't2|t4': ['t2', 11, 9], 't3|t4': ['t4', 11, 9] }
    for (const m of d.matches) {
      const a = (m.a as { team: string }).team, b = (m.b as { team: string }).team
      const [w, hi, lo] = res[[a, b].sort().join('|')]
      m.score = w === a ? [hi, lo] : [lo, hi]
    }
    expect(standings(d, 'A').slice(0, 2).map(x => x.team)).toEqual(['t2', 't1'])
  })
})

describe('brackets', () => {
  it('seeds 1 and 2 can only meet in the final', () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6])
  })
  it('single elimination of 8 plays 7 games and crowns the top seed', () => {
    const d = playAll(newTournament(setup()))
    expect(d.matches.filter(m => m.score).length).toBe(7)
    expect(champion(d)).toBe('t1')
    expect(roundName(d, d.matches.find(m => m.id === 'W3-1')!)).toBe('Final')
    expect(roundName(d, d.matches.find(m => m.id === 'W2-1')!)).toBe('Semifinals')
  })
  it('gives byes to the top seeds when the count is not a power of two', () => {
    for (const n of [3, 5, 6, 7, 9, 12, 13]) {
      const d = newTournament(setup({ teams: teams(n) }))
      const r = resolve(d)
      const byes = d.matches.filter(m => r.get(m.id)!.status === 'bye')
      const real = d.matches.filter(m => r.get(m.id)!.num)
      expect(real.length).toBe(n - 1)
      expect(byes.every(m => m.round === 1)).toBe(true)
      const done = playAll(d)
      expect(done.matches.filter(m => m.score).length).toBe(n - 1)
      expect(champion(done)).toBe('t1')
    }
  })
  it('double elimination: every team but the champion loses twice, and the reset final is played only when needed', () => {
    for (const n of [3, 4, 5, 6, 7, 8, 11, 16]) {
      // top seed wins all: no second final
      const d = playAll(newTournament(setup({ format: 'double', teams: teams(n) })))
      expect(champion(d)).toBe('t1')
      const r = resolve(d)
      expect(r.get('F2')!.status).toBe('skipped')
      const losses = new Map<string, number>()
      for (const m of d.matches) { const x = r.get(m.id)!; if (x.status === 'done') losses.set(x.loser!, (losses.get(x.loser!) ?? 0) + 1) }
      for (const t of teams(n)) expect(losses.get(t.id) ?? 0).toBe(t.id === 't1' ? 0 : 2)
      expect(d.matches.filter(m => m.score).length).toBe(2 * n - 2)
    }
  })
  it('plays the second final when the losers bracket team wins the first', () => {
    // t1 loses the winners final to nobody but drops once: make t2 win every game against t1 only in the first final
    const d = newTournament(setup({ format: 'double', teams: teams(4) }))
    let finals = 0
    const done = playAll(d, (a, b) => {
      const r = resolve(d)
      const f1 = r.get('F1')!
      if (f1.status === 'ready' && [a, b].sort().join() === [f1.a, f1.b].sort().join() && finals++ === 0) return a !== 't1'
      return Number(a.slice(1)) < Number(b.slice(1))
    })
    const r = resolve(done)
    expect(r.get('F2')!.status).toBe('done')
    expect(champion(done)).toBe('t1')
    expect(done.matches.filter(m => m.score).length).toBe(7)
  })
  it('without the reset option the first final decides it', () => {
    const ms = bracketMatches(4, true, false)
    expect(ms.some(m => m.id === 'F2')).toBe(false)
  })
  it('locks a score once the next match has one, and moves teams when an early score is corrected', () => {
    const d = newTournament(setup({ teams: teams(4) }))
    d.matches.find(m => m.id === 'W1-1')!.score = [11, 3]
    d.matches.find(m => m.id === 'W1-2')!.score = [11, 3]
    expect(scoreBlock(d, 'W1-1')).toBeNull()
    expect(resolve(d).get('W2-1')!.a).toBe('t1')
    d.matches.find(m => m.id === 'W1-1')!.score = [3, 11]
    expect(resolve(d).get('W2-1')!.a).toBe('t4')
    d.matches.find(m => m.id === 'W2-1')!.score = [11, 9]
    expect(scoreBlock(d, 'W1-1')).toMatch(/next match/)
    expect(scoreBlock(d, 'W2-1')).toBeNull()
  })
})

describe('groups, then the bracket', () => {
  it('seeds group winners first and keeps teams from the same group apart in the first round', () => {
    const d = newTournament(setup({ format: 'groups_single', groups: 2, advance: 4, teams: teams(10) }))
    expect(setupProblem(setup({ format: 'groups_single', groups: 2, advance: 4, teams: teams(10) }))).toBeNull()
    playAll(d)
    expect(phase(d)).toBe('groups_done')
    const seeds = knockoutSeeds(d)
    expect(seeds.length).toBe(8)
    expect(seeds.slice(0, 2).sort()).toEqual(['t1', 't2'])
    const o = seedOrder(8)
    for (let i = 0; i < 4; i++) expect(d.groupOf[seeds[o[2 * i] - 1]]).not.toBe(d.groupOf[seeds[o[2 * i + 1] - 1]])
    const k = startKnockout(d)
    expect(phase(k)).toBe('bracket')
    expect(scoreBlock(k, k.matches[0].id)).toMatch(/locked/)
    expect(undoKnockout(k).matches.every(m => m.stage === 'group')).toBe(true)
    const end = playAll(k)
    expect(phase(end)).toBe('done')
    expect(champion(end)).toBe('t1')
  })
  it('explains setups that cannot work', () => {
    expect(setupProblem(setup({ teams: teams(1) }))).toMatch(/at least 2/)
    expect(setupProblem(setup({ format: 'groups_single', groups: 3, advance: 2, teams: teams(5) }))).toMatch(/up to 2 groups/)
    expect(setupProblem(setup({ format: 'groups_single', groups: 2, advance: 3, teams: teams(4) }))).toMatch(/up to 2 can go on/)
    expect(setupProblem(setup({ teams: [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'ana ' }] }))).toMatch(/Two teams/)
  })
})
