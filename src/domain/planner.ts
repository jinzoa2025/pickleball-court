/** Session planner: how many games a session fits and how long people wait between turns. Pure math, no server calls. */

export interface PlanInput {
  /** people taking part */
  people: number
  /** courts in use */
  courts: number
  /** minutes for one game, change of players included */
  gameMinutes: number
  /** length of the session in hours */
  hours: number
  /** players on a court: 4 for doubles, 2 for singles */
  perGame: number
}

export interface Plan {
  /** games one court fits in the session (whole games only) */
  rounds: number
  /** courts that can be filled with the people there */
  courtsUsed: number
  /** players on court at once */
  onCourt: number
  /** games played on all courts together */
  totalGames: number
  /** average games each person plays */
  gamesPerPerson: number
  /** average minutes a person sits out between turns */
  waitMinutes: number
  /** people sitting out while every court plays */
  sittingOut: number
  /** short reason when the numbers can't make a game */
  problem: string | null
}

const n = (v: number) => (Number.isFinite(v) ? v : 0)

export function plan(i: PlanInput): Plan {
  const people = Math.max(0, Math.floor(n(i.people)))
  const courts = Math.max(0, Math.floor(n(i.courts)))
  const perGame = Math.max(2, Math.floor(n(i.perGame)) || 4)
  const gameMinutes = Math.max(0, n(i.gameMinutes))
  const hours = Math.max(0, n(i.hours))
  const empty = (problem: string): Plan => ({ rounds: 0, courtsUsed: 0, onCourt: 0, totalGames: 0, gamesPerPerson: 0, waitMinutes: 0, sittingOut: people, problem })
  if (courts < 1) return empty('Add at least 1 court.')
  if (gameMinutes <= 0) return empty('Set how long one game takes.')
  if (hours <= 0) return empty('Set how long the session runs.')
  if (people < perGame) return empty(`It takes ${perGame} people to play one game.`)
  // more courts than the people can fill: only the full ones count
  const courtsUsed = Math.min(courts, Math.floor(people / perGame))
  const onCourt = courtsUsed * perGame
  const rounds = Math.floor((hours * 60) / gameMinutes + 1e-9)
  const totalGames = rounds * courtsUsed
  const gamesPerPerson = (totalGames * perGame) / people
  const sittingOut = people - onCourt
  const waitMinutes = (sittingOut / onCourt) * gameMinutes
  return { rounds, courtsUsed, onCourt, totalGames, gamesPerPerson, waitMinutes, sittingOut, problem: rounds < 1 ? 'One game is longer than the session.' : null }
}

/** One decimal place, like 14.6. */
export const oneDp = (v: number) => (Math.round(v * 10) / 10).toFixed(1)
/** Whole minutes, like 9. */
export const wholeMin = (v: number) => Math.round(v)

/** What the admin typed a target for. */
export type Target = 'games' | 'perPerson' | 'wait'
/** Which input moves to meet the target. */
export type SolveFor = 'gameMinutes' | 'people' | 'hours' | 'courts'

export interface Solved { input: PlanInput; problem: string | null }

const down = (v: number, step: number) => Math.floor(v / step + 1e-9) * step
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step

/**
 * Work back from a target (total games, games per person, or longest wait) to the one input that should change.
 * Game minutes round down to half minutes and hours round up to quarter hours, so the target is met or beaten.
 */
export function solve(i: PlanInput, target: Target, value: number, by: SolveFor): Solved {
  const k = Math.max(2, Math.floor(i.perGame) || 4)
  const P = Math.floor(i.people), C = Math.max(1, Math.floor(i.courts)), H = i.hours, m = i.gameMinutes
  const R = m > 0 ? Math.floor((H * 60) / m + 1e-9) : 0
  const no = (problem: string): Solved => ({ input: i, problem })
  const ok = (x: Partial<PlanInput>): Solved => ({ input: { ...i, ...x }, problem: null })
  if (!Number.isFinite(value) || value < 0) return no('Type a number.')

  if (target === 'wait') {
    // wait = (people − on court) ÷ on court × minutes; the session length plays no part
    if (by === 'hours') return no('Wait time does not depend on hours. Change game minutes, people or courts instead.')
    if (by === 'gameMinutes') {
      if (P <= C * k) return no('Everyone is on court already, so nobody waits.')
      const mm = down((value * C * k) / (P - C * k), 0.5)
      return mm >= 0.5 ? ok({ gameMinutes: mm }) : no('That wait is too short for any game length.')
    }
    if (by === 'people') {
      if (m <= 0) return no('Set game minutes first.')
      return ok({ people: Math.floor(C * k * (1 + value / m) + 1e-9) })
    }
    if (m <= 0) return no('Set game minutes first.')
    return ok({ courts: Math.max(1, Math.ceil(P / (k * (1 + value / m)) - 1e-9)) })
  }

  // games: total games = rounds × courts; per person = total × players per game ÷ people
  if (value <= 0) return no('Type a number above 0.')
  const totalNeeded = target === 'games' ? value : (value * P) / k
  if (target === 'perPerson' && P < k) return no(`It takes ${k} people to play one game.`)
  if (by === 'people') {
    if (target === 'games') return no('Total games do not depend on people. Change game minutes, hours or courts instead.')
    return ok({ people: Math.max(k, Math.floor((R * Math.min(C, Math.floor(P / k)) * k) / value + 1e-9)) })
  }
  const usable = Math.min(C, Math.max(1, Math.floor(P / k)))
  if (by === 'courts') {
    if (R < 1) return no('Set game minutes and hours first.')
    const cc = Math.ceil(totalNeeded / R - 1e-9)
    if (target === 'perPerson' && cc * k > P) return no(`${P} people can fill only ${Math.floor(P / k)} courts.`)
    return ok({ courts: Math.max(1, cc) })
  }
  const rounds = Math.ceil(totalNeeded / usable - 1e-9)
  if (by === 'gameMinutes') {
    const mm = down((H * 60) / rounds, 0.5)
    return mm >= 0.5 ? ok({ gameMinutes: mm }) : no('Too many games for the time. Add hours or courts.')
  }
  if (m <= 0) return no('Set game minutes first.')
  return ok({ hours: up((rounds * m) / 60, 0.25) })
}
