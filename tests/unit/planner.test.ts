import { describe, expect, it } from 'vitest'
import { oneDp, plan, solve, wholeMin } from '@/domain/planner'

describe('session planner', () => {
  // the reference table: 3 courts, 4 hours, doubles
  const ref: [number, number, number, string, number][] = [
    [28, 5, 144, '20.6', 7], [28, 7, 102, '14.6', 9], [28, 10, 72, '10.3', 13],
    [32, 5, 144, '18.0', 8], [32, 7, 102, '12.8', 12], [32, 10, 72, '9.0', 17],
    [40, 5, 144, '14.4', 12], [40, 7, 102, '10.2', 16], [40, 10, 72, '7.2', 23],
    [50, 5, 144, '11.5', 16], [50, 7, 102, '8.2', 22], [50, 10, 72, '5.8', 32],
  ]
  it.each(ref)('%i people, %i min games', (people, gameMinutes, total, perPerson, wait) => {
    const p = plan({ people, courts: 3, gameMinutes, hours: 4, perGame: 4 })
    expect(p.totalGames).toBe(total)
    expect(oneDp(p.gamesPerPerson)).toBe(perPerson)
    expect(wholeMin(p.waitMinutes)).toBe(wait)
    expect(p.problem).toBeNull()
  })

  it('uses only the courts the people can fill', () => {
    const p = plan({ people: 9, courts: 3, gameMinutes: 10, hours: 2, perGame: 4 })
    expect(p.courtsUsed).toBe(2)
    expect(p.totalGames).toBe(24)
    expect(p.sittingOut).toBe(1)
  })

  it('no wait when everyone fits on court', () => {
    const p = plan({ people: 12, courts: 3, gameMinutes: 10, hours: 1, perGame: 4 })
    expect(p.waitMinutes).toBe(0)
    expect(p.gamesPerPerson).toBe(6)
  })

  it('singles', () => {
    const p = plan({ people: 10, courts: 2, gameMinutes: 15, hours: 3, perGame: 2 })
    expect(p.totalGames).toBe(24)
    expect(oneDp(p.gamesPerPerson)).toBe('4.8')
    expect(wholeMin(p.waitMinutes)).toBe(23)
  })

  it('explains numbers that make no game', () => {
    expect(plan({ people: 3, courts: 2, gameMinutes: 10, hours: 2, perGame: 4 }).problem).toMatch(/4 people/)
    expect(plan({ people: 20, courts: 0, gameMinutes: 10, hours: 2, perGame: 4 }).problem).toMatch(/court/)
    expect(plan({ people: 20, courts: 2, gameMinutes: 0, hours: 2, perGame: 4 }).problem).toMatch(/game/)
    expect(plan({ people: 20, courts: 2, gameMinutes: 90, hours: 1, perGame: 4 }).problem).toMatch(/longer/)
  })
})

describe('session planner, working back', () => {
  const base = { people: 32, courts: 3, gameMinutes: 7, hours: 4, perGame: 4 }
  it('games per person by game length', () => {
    const s = solve(base, 'perPerson', 15, 'gameMinutes')
    expect(s.problem).toBeNull()
    expect(plan(s.input).gamesPerPerson).toBeGreaterThanOrEqual(15)
  })
  it('games per person by hours', () => {
    const s = solve(base, 'perPerson', 15, 'hours')
    expect(s.input.hours % 0.25).toBe(0)
    expect(plan(s.input).gamesPerPerson).toBeGreaterThanOrEqual(15)
    expect(plan({ ...s.input, hours: s.input.hours - 0.25 }).gamesPerPerson).toBeLessThan(15)
  })
  it('games per person by people', () => {
    const s = solve(base, 'perPerson', 15, 'people')
    expect(plan(s.input).gamesPerPerson).toBeGreaterThanOrEqual(15)
    expect(plan({ ...s.input, people: s.input.people + 1 }).gamesPerPerson).toBeLessThan(15)
  })
  it('games per person by courts', () => {
    const s = solve({ ...base, people: 50 }, 'perPerson', 12, 'courts')
    expect(s.input.courts).toBe(5)
    expect(plan(s.input).gamesPerPerson).toBeGreaterThanOrEqual(12)
  })
  it('total games by game length', () => {
    const s = solve(base, 'games', 120, 'gameMinutes')
    expect(plan(s.input).totalGames).toBeGreaterThanOrEqual(120)
  })
  it('wait by game length, people and courts', () => {
    const a = solve(base, 'wait', 10, 'gameMinutes')
    expect(wholeMin(plan(a.input).waitMinutes)).toBeLessThanOrEqual(10)
    const b = solve(base, 'wait', 15, 'people')
    expect(plan(b.input).waitMinutes).toBeLessThanOrEqual(15)
    expect(plan({ ...b.input, people: b.input.people + 1 }).waitMinutes).toBeGreaterThan(15)
    const c = solve({ ...base, people: 50 }, 'wait', 10, 'courts')
    expect(plan(c.input).waitMinutes).toBeLessThanOrEqual(10)
  })
  it('says when a target cannot move that input', () => {
    expect(solve(base, 'wait', 10, 'hours').problem).toMatch(/hours/)
    expect(solve(base, 'games', 100, 'people').problem).toMatch(/people/)
  })
})
