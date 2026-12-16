import type { Team } from './types'

/**
 * Who serves, for doubles with side-out scoring.
 * Only the serving team scores. When the serving team loses a rally, the partner serves next (server 2).
 * When server 2 loses a rally it is a side out, and the other team serves with server 1.
 * The game starts at 0-0-2: the first team gets only one server.
 */
export interface Serve {
  team: Team
  num: 1 | 2
  /** player id of the server */
  player: string
  /** who stands on the right when that team's score is even (they serve first at each side out on even scores) */
  first: { A: string; B: string }
  /** serve tracking turned off for this game (rally scoring) */
  off?: boolean
}

export type Teams = { A: string[]; B: string[] }

const other = (t: Team): Team => (t === 'A' ? 'B' : 'A')
export const partnerOf = (teams: Teams, t: Team, id: string) => teams[t].find(x => x !== id) ?? id

/** The usual start: Team A serves first from the right, as server 2. */
export function startServe(teams: Teams, first: Team = 'A'): Serve {
  // sorted, so every device picks the same first server without asking
  const A = [...teams.A].sort()[0] ?? '', B = [...teams.B].sort()[0] ?? ''
  return { team: first, num: 2, player: first === 'A' ? A : B, first: { A, B } }
}

/** The player on the right side for a team at its current score. */
export function rightPlayer(s: Serve, teams: Teams, t: Team, score: number): string {
  return score % 2 === 0 ? s.first[t] : partnerOf(teams, t, s.first[t])
}

/** The serving team lost the rally: second server, or side out. No point is scored. */
export function serveLost(s: Serve, teams: Teams, scoreA: number, scoreB: number): Serve {
  if (s.num === 1) return { ...s, num: 2, player: partnerOf(teams, s.team, s.player) }
  const t = other(s.team)
  return { ...s, team: t, num: 1, player: rightPlayer(s, teams, t, t === 'A' ? scoreA : scoreB) }
}

/** Set the server by hand. The server is taken to be on the right, so later side outs follow from here. */
export function setServer(s: Serve, teams: Teams, t: Team, player: string, num: 1 | 2, score: number): Serve {
  const first = { ...s.first }
  if (score % 2 === 0) first[t] = player; else first[t] = partnerOf(teams, t, player)
  return { ...s, team: t, player, num, first, off: false }
}

/** The score as players call it: serving team's score, the other team's score, then the server number. */
export function scoreCall(s: Serve, scoreA: number, scoreB: number): string {
  const mine = s.team === 'A' ? scoreA : scoreB, theirs = s.team === 'A' ? scoreB : scoreA
  return `${mine}-${theirs}-${s.num}`
}

/** A stored serve is only used if it still fits the players on court. */
export function validServe(s: unknown, teams: Teams): s is Serve {
  if (!s || typeof s !== 'object') return false
  const v = s as Serve
  return (v.team === 'A' || v.team === 'B') && (v.num === 1 || v.num === 2) && teams[v.team].includes(v.player)
    && teams.A.includes(v.first?.A) && teams.B.includes(v.first?.B)
}

export function serveOf(stored: unknown, teams: Teams): Serve {
  return validServe(stored, teams) ? stored : startServe(teams)
}
