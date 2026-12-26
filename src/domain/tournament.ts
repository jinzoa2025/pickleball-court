/**
 * Tournaments: round robin groups, then single or double elimination brackets.
 * Everything here is plain data in and plain data out, so the server, the demo and the screens all agree.
 *
 * A tournament is one JSON object (TData). Matches never store who plays in them when that depends on other
 * results: a bracket match says "winner of W1-2" or "loser of W2-1", and resolve() works out the teams from the
 * scores every time. So correcting a score moves everything after it, as long as nothing after it has a score yet.
 */

export type TFormat = 'round_robin' | 'groups_single' | 'groups_double' | 'single' | 'double'
export const T_FORMATS: readonly TFormat[] = ['round_robin', 'groups_single', 'groups_double', 'single', 'double']
export const T_FORMAT_LABEL: Record<TFormat, string> = {
  round_robin: 'Round robin',
  groups_single: 'Groups, then single elimination',
  groups_double: 'Groups, then double elimination',
  single: 'Single elimination',
  double: 'Double elimination',
}
export const hasGroups = (f: TFormat) => f === 'round_robin' || f === 'groups_single' || f === 'groups_double'
export const hasBracket = (f: TFormat) => f !== 'round_robin'
export const isDouble = (f: TFormat) => f === 'groups_double' || f === 'double'

export interface TTeam { id: string; name: string; players?: string[] }
/** Where a side of a match comes from. */
export type TSrc = { team: string } | { seed: number } | { win: string } | { lose: string }
export interface TMatch {
  id: string
  stage: 'group' | 'bracket'
  /** Group letter, for group matches. */
  group?: string
  /** Bracket side: W winners (or the only bracket), L losers, F grand final. */
  side?: 'W' | 'L' | 'F'
  round: number
  order: number
  a: TSrc
  b: TSrc
  /** Points for side a and side b once the game is over. */
  score?: [number, number] | null
  /** Set while the game is being played. */
  on?: boolean
  court?: string | null
  /** The second grand final, played only when the losers bracket team wins the first. */
  ifNeeded?: boolean
}
export interface TData {
  v: 1
  format: TFormat
  /** Points a game is played to. Shown to players; scores are not forced to it. */
  target: number
  /** How many teams from each group go on to the bracket. */
  advance: number
  /** Double elimination: play a second final if the losers bracket team wins the first. */
  reset: boolean
  /** Teams in seed order. */
  teams: TTeam[]
  /** Group letters in order, and which group each team is in. */
  groups: string[]
  groupOf: Record<string, string>
  /** Team ids in bracket seed order, set when the bracket is made. */
  seeds?: string[]
  matches: TMatch[]
}

export const GROUP_LETTERS = 'ABCDEFGH'.split('')
export const T_LIMITS = { teams: 64, groups: 8, name: 60, score: 99 }

// ---- making a tournament ------------------------------------------------------

export interface TSetup {
  format: TFormat; target: number; groups: number; advance: number; reset: boolean
  teams: TTeam[]
}

/** Checks a setup and returns a plain sentence for the first problem, or null when it is fine. */
export function setupProblem(s: TSetup): string | null {
  const n = s.teams.length
  if (n < 2) return 'Add at least 2 teams.'
  if (n > T_LIMITS.teams) return `A tournament can have up to ${T_LIMITS.teams} teams.`
  const names = new Set<string>()
  for (const t of s.teams) {
    const k = t.name.trim().toLowerCase()
    if (!k) return 'Every team needs a name.'
    if (names.has(k)) return `Two teams are called "${t.name.trim()}". Give each team its own name.`
    names.add(k)
  }
  if ((s.format === 'double') && n < 3) return 'Double elimination needs at least 3 teams.'
  if (hasGroups(s.format)) {
    if (s.groups < 1 || s.groups > T_LIMITS.groups) return `Pick 1 to ${T_LIMITS.groups} groups.`
    const smallest = Math.floor(n / s.groups)
    if (smallest < 2) return `With ${n} teams you can have up to ${Math.floor(n / 2)} groups, so each group has at least 2 teams.`
    if (hasBracket(s.format)) {
      if (s.advance < 1) return 'At least 1 team from each group goes on.'
      if (s.advance > smallest) return `Each group has ${smallest} teams or more, so up to ${smallest} can go on.`
      const total = s.advance * s.groups
      if (total < 2) return 'At least 2 teams must go on to the bracket. Go on with more teams per group.'
      if (isDouble(s.format) && total < 3) return 'Double elimination needs at least 3 teams in the bracket.'
    }
  }
  return null
}

/** Puts teams in groups by snake order (A B C C B A ...), so each group gets a fair mix of seeds. */
export function snakeGroups(teamIds: string[], count: number): Record<string, string> {
  const out: Record<string, string> = {}
  teamIds.forEach((id, i) => {
    const lap = Math.floor(i / count), pos = i % count
    out[id] = GROUP_LETTERS[lap % 2 === 0 ? pos : count - 1 - pos]
  })
  return out
}

/** Round robin rounds by the circle method: every team plays every other team once, and no team plays twice in a round. */
export function roundRobin(ids: string[]): [string, string][][] {
  const list: (string | null)[] = [...ids]
  if (list.length % 2) list.push(null)
  const n = list.length, rounds: [string, string][][] = []
  for (let r = 0; r < n - 1; r++) {
    const games: [string, string][] = []
    for (let i = 0; i < n / 2; i++) {
      const x = list[i], y = list[n - 1 - i]
      if (x && y) games.push(r % 2 && i === 0 ? [y, x] : [x, y])
    }
    rounds.push(games)
    list.splice(1, 0, list.pop()!)
  }
  return rounds
}

export function newTournament(s: TSetup): TData {
  const d: TData = { v: 1, format: s.format, target: s.target, advance: s.advance, reset: s.reset, teams: s.teams, groups: [], groupOf: {}, matches: [] }
  if (hasGroups(s.format)) {
    d.groups = GROUP_LETTERS.slice(0, s.groups)
    d.groupOf = snakeGroups(s.teams.map(t => t.id), s.groups)
    d.matches = groupMatches(d)
  } else {
    d.seeds = s.teams.map(t => t.id)
    d.matches = bracketMatches(d.seeds.length, isDouble(s.format), s.reset)
  }
  return d
}

function groupMatches(d: TData): TMatch[] {
  const out: TMatch[] = []
  for (const g of d.groups) {
    const ids = d.teams.map(t => t.id).filter(id => d.groupOf[id] === g)
    roundRobin(ids).forEach((games, r) => games.forEach(([a, b], i) => out.push({ id: `G${g}-${r + 1}-${i + 1}`, stage: 'group', group: g, round: r + 1, order: i + 1, a: { team: a }, b: { team: b } })))
  }
  return out
}

/** Bracket positions for seeds: 1 v 8, 4 v 5, 2 v 7, 3 v 6 for 8, so the top two seeds can only meet in the final. */
export function seedOrder(size: number): number[] {
  let o = [1]
  while (o.length < size) { const n = o.length * 2; o = o.flatMap(s => [s, n + 1 - s]) }
  return o
}

/** The whole bracket for n teams, with byes for the top seeds when n is not a power of two. */
export function bracketMatches(n: number, double: boolean, reset: boolean): TMatch[] {
  let size = 2
  while (size < n) size *= 2
  const k = Math.log2(size)
  const order = seedOrder(size)
  const out: TMatch[] = []
  const m = (side: 'W' | 'L' | 'F', round: number, order: number, a: TSrc, b: TSrc, extra: Partial<TMatch> = {}): TMatch =>
    ({ id: side === 'F' ? `F${order}` : `${side}${round}-${order}`, stage: 'bracket', side, round, order, a, b, ...extra })
  for (let i = 0; i < size / 2; i++) out.push(m('W', 1, i + 1, { seed: order[2 * i] }, { seed: order[2 * i + 1] }))
  for (let r = 2; r <= k; r++) {
    for (let i = 0; i < size / 2 ** r; i++) out.push(m('W', r, i + 1, { win: `W${r - 1}-${2 * i + 1}` }, { win: `W${r - 1}-${2 * i + 2}` }))
  }
  if (!double) return out
  if (k === 1) {
    out.push(m('F', 1, 1, { win: 'W1-1' }, { lose: 'W1-1' }))
  } else {
    for (let i = 0; i < size / 4; i++) out.push(m('L', 1, i + 1, { lose: `W1-${2 * i + 1}` }, { lose: `W1-${2 * i + 2}` }))
    for (let j = 1; j <= k - 1; j++) {
      const cnt = size / 2 ** (j + 1)
      // losers drop in from the other end every other round, so teams that just met do not meet again at once
      for (let i = 0; i < cnt; i++) out.push(m('L', 2 * j, i + 1, { win: `L${2 * j - 1}-${i + 1}` }, { lose: `W${j + 1}-${j % 2 ? cnt - i : i + 1}` }))
      if (j < k - 1) for (let i = 0; i < cnt / 2; i++) out.push(m('L', 2 * j + 1, i + 1, { win: `L${2 * j}-${2 * i + 1}` }, { win: `L${2 * j}-${2 * i + 2}` }))
    }
    out.push(m('F', 1, 1, { win: `W${k}-1` }, { win: `L${2 * k - 2}-1` }))
  }
  if (reset) out.push(m('F', 1, 2, { win: 'F1' }, { lose: 'F1' }, { ifNeeded: true }))
  return out
}

// ---- working out who plays and who won ------------------------------------------

export type TStatus = 'waiting' | 'ready' | 'live' | 'done' | 'bye' | 'empty' | 'skipped'
export interface TResolved {
  /** Team id, null when nobody comes (a bye), undefined when not known yet. */
  a: string | null | undefined
  b: string | null | undefined
  winner: string | null | undefined
  loser: string | null | undefined
  status: TStatus
  /** Match number for calling it out: "Match 5". Only real games get one. */
  num?: number
}

export function resolve(d: TData): Map<string, TResolved> {
  const byId = new Map(d.matches.map(m => [m.id, m]))
  const memo = new Map<string, TResolved>()
  const seeds = d.seeds ?? []
  const side = (s: TSrc): string | null | undefined => {
    if ('team' in s) return s.team
    if ('seed' in s) return seeds[s.seed - 1] ?? null
    const r = one('win' in s ? s.win : s.lose)
    return 'win' in s ? r.winner : r.loser
  }
  const one = (id: string): TResolved => {
    const hit = memo.get(id)
    if (hit) return hit
    const m = byId.get(id)
    if (!m) return { a: null, b: null, winner: null, loser: null, status: 'empty' }
    const a = side(m.a), b = side(m.b)
    let r: TResolved
    if (a === null && b === null) r = { a, b, winner: null, loser: null, status: 'empty' }
    else if (a === null || b === null) r = { a, b, winner: a ?? b, loser: null, status: 'bye' }
    else if (a === undefined || b === undefined) r = { a, b, winner: undefined, loser: undefined, status: 'waiting' }
    else if (m.score) {
      const aWon = m.score[0] > m.score[1]
      r = { a, b, winner: aWon ? a : b, loser: aWon ? b : a, status: 'done' }
    } else r = { a, b, winner: undefined, loser: undefined, status: m.on ? 'live' : 'ready' }
    if (m.ifNeeded) {
      // the second final is only played when the team from the losers bracket wins the first
      const f1 = one('F1'), first = byId.get('F1')
      const wbChamp = first ? side(first.a) : undefined
      if (f1.status === 'done' && f1.winner === wbChamp) r = { a: null, b: null, winner: null, loser: null, status: 'skipped' }
      else if (f1.status !== 'done') r = { ...r, status: 'waiting' }
    }
    memo.set(id, r)
    return r
  }
  for (const m of d.matches) one(m.id)
  // number the real games in the order they are played; bracket numbers carry on after the group games, so no two games share a number
  let g = 0
  for (const m of [...d.matches].filter(x => x.stage === 'group').sort((x, y) => x.round - y.round || x.group!.localeCompare(y.group!) || x.order - y.order)) memo.get(m.id)!.num = ++g
  for (const m of [...d.matches].filter(x => x.stage === 'bracket' && !structurallyEmpty(d, x)).sort((x, y) => wave(x) - wave(y) || x.order - y.order)) memo.get(m.id)!.num = ++g
  return memo
}

/** When a bracket round is played: W1, L1, W2, L2, L3, W3, L4, L5, ... then the final. */
function wave(m: TMatch): number {
  if (m.side === 'F') return 10_000 + m.order
  if (m.side === 'W') return m.round * 10
  if (m.round === 1) return 15
  const j = Math.floor(m.round / 2)
  return (j + 1) * 10 + (m.round % 2 ? 6 : 5)
}

/** A bracket match that is a bye from the start, because seeds run out. These never need a score. */
function structurallyEmpty(d: TData, m: TMatch): boolean {
  if (m.ifNeeded) return false
  const n = (d.seeds ?? []).length
  const byId = new Map(d.matches.map(x => [x.id, x]))
  const memo = new Map<string, boolean>()
  const empty = (s: TSrc): boolean => {
    if ('team' in s) return false
    if ('seed' in s) return s.seed > n
    const id = 'win' in s ? s.win : s.lose
    const x = byId.get(id)
    if (!x) return true
    const key = ('win' in s ? 'w:' : 'l:') + id
    if (!memo.has(key)) memo.set(key, 'win' in s ? empty(x.a) && empty(x.b) : empty(x.a) || empty(x.b))
    return memo.get(key)!
  }
  return empty(m.a) || empty(m.b)
}

// ---- standings --------------------------------------------------------------------

export interface TStanding {
  team: string; played: number; w: number; l: number; pf: number; pa: number; diff: number
  /** Results in the order they were played, for the W and L chips. */
  form: ('W' | 'L')[]
  rank: number
}

/**
 * Group table. Ranked by wins. Two teams level on wins are split by the game between them.
 * Otherwise point difference, then points scored, then seed.
 */
export function standings(d: TData, group: string): TStanding[] {
  const ids = d.teams.map(t => t.id).filter(id => d.groupOf[id] === group)
  const seedIdx = new Map(d.teams.map((t, i) => [t.id, i]))
  const rows = new Map<string, TStanding>(ids.map(id => [id, { team: id, played: 0, w: 0, l: 0, pf: 0, pa: 0, diff: 0, form: [], rank: 0 }]))
  const h2h = new Map<string, string>()
  const games = d.matches.filter(m => m.stage === 'group' && m.group === group && m.score).sort((x, y) => x.round - y.round || x.order - y.order)
  for (const m of games) {
    const a = (m.a as { team: string }).team, b = (m.b as { team: string }).team
    const [sa, sb] = m.score!
    const ra = rows.get(a), rb = rows.get(b)
    if (!ra || !rb) continue
    ra.played++; rb.played++
    ra.pf += sa; ra.pa += sb; rb.pf += sb; rb.pa += sa
    if (sa > sb) { ra.w++; rb.l++; ra.form.push('W'); rb.form.push('L'); h2h.set(`${a}|${b}`, a); h2h.set(`${b}|${a}`, a) }
    else { rb.w++; ra.l++; rb.form.push('W'); ra.form.push('L'); h2h.set(`${a}|${b}`, b); h2h.set(`${b}|${a}`, b) }
  }
  for (const r of rows.values()) r.diff = r.pf - r.pa
  const base = (x: TStanding, y: TStanding) => y.diff - x.diff || y.pf - x.pf || seedIdx.get(x.team)! - seedIdx.get(y.team)!
  const list = [...rows.values()].sort((x, y) => y.w - x.w || base(x, y))
  // two teams level on wins: the one that won the game between them goes first
  const out: TStanding[] = []
  for (let i = 0; i < list.length;) {
    let j = i
    while (j < list.length && list[j].w === list[i].w) j++
    const tie = list.slice(i, j)
    if (tie.length === 2) {
      const w = h2h.get(`${tie[0].team}|${tie[1].team}`)
      if (w === tie[1].team) tie.reverse()
    }
    out.push(...tie)
    i = j
  }
  out.forEach((r, i) => (r.rank = i + 1))
  return out
}

// ---- moving from groups to the bracket ----------------------------------------------

export const groupsDone = (d: TData) => d.matches.filter(m => m.stage === 'group').every(m => !!m.score)
export const bracketMade = (d: TData) => d.matches.some(m => m.stage === 'bracket')

/**
 * Bracket seeds from the group tables: every group winner first, then every runner-up, and so on.
 * Within the same place, the better record seeds higher. Then first-round games between two teams
 * from the same group are swapped apart where that can be done with a team of the same place.
 */
export function knockoutSeeds(d: TData): string[] {
  const tables = d.groups.map(g => standings(d, g))
  const seeds: string[] = []
  for (let p = 0; p < d.advance; p++) {
    const level = tables.map(t => t[p]).filter(Boolean)
    level.sort((x, y) => (y.w / Math.max(1, y.played)) - (x.w / Math.max(1, x.played)) || (y.diff / Math.max(1, y.played)) - (x.diff / Math.max(1, x.played))
      || y.pf - x.pf || d.groupOf[x.team].localeCompare(d.groupOf[y.team]))
    seeds.push(...level.map(r => r.team))
  }
  const place = new Map<string, number>()
  tables.forEach(t => t.forEach(r => place.set(r.team, r.rank)))
  let size = 2
  while (size < seeds.length) size *= 2
  const o = seedOrder(size)
  const pairs: [number, number][] = []
  for (let i = 0; i < size / 2; i++) { const [x, y] = [o[2 * i], o[2 * i + 1]]; if (x <= seeds.length && y <= seeds.length) pairs.push(x < y ? [x, y] : [y, x]) }
  const g = (s: number) => d.groupOf[seeds[s - 1]]
  for (const p of pairs) {
    if (g(p[0]) !== g(p[1])) continue
    const swap = pairs.find(q => q !== p && place.get(seeds[q[1] - 1]) === place.get(seeds[p[1] - 1]) && g(q[1]) !== g(p[0]) && g(p[1]) !== g(q[0]))
    if (swap) { const t = seeds[p[1] - 1]; seeds[p[1] - 1] = seeds[swap[1] - 1]; seeds[swap[1] - 1] = t }
  }
  return seeds
}

export function startKnockout(d: TData): TData {
  const seeds = knockoutSeeds(d)
  return { ...d, seeds, matches: [...d.matches.filter(m => m.stage === 'group'), ...bracketMatches(seeds.length, isDouble(d.format), d.reset)] }
}
export function undoKnockout(d: TData): TData {
  const { seeds: _s, ...rest } = d
  return { ...rest, matches: d.matches.filter(m => m.stage === 'group') }
}

// ---- results ------------------------------------------------------------------------

export type TPhase = 'groups' | 'groups_done' | 'bracket' | 'done'
export function phase(d: TData, r = resolve(d)): TPhase {
  if (bracketMade(d)) return champion(d, r) ? 'done' : 'bracket'
  if (!groupsDone(d)) return 'groups'
  return hasBracket(d.format) ? 'groups_done' : 'done'
}

/** The winner once the last game is in. Round robin with one group: the top team. */
export function champion(d: TData, r = resolve(d)): string | null {
  if (!bracketMade(d)) {
    if (!hasBracket(d.format) && d.groups.length === 1 && groupsDone(d)) return standings(d, d.groups[0])[0]?.team ?? null
    return null
  }
  const f2 = d.matches.find(m => m.id === 'F2'), f1 = d.matches.find(m => m.id === 'F1')
  if (f2) {
    const x = r.get('F2')!
    if (x.status === 'done') return x.winner ?? null
    if (x.status === 'skipped') return r.get('F1')!.winner ?? null
    return null
  }
  if (f1) { const x = r.get('F1')!; return x.status === 'done' ? x.winner ?? null : null }
  const last = d.matches.filter(m => m.side === 'W').sort((x, y) => y.round - x.round)[0]
  const x = last ? r.get(last.id) : undefined
  return x && (x.status === 'done' || x.status === 'bye') ? x.winner ?? null : null
}

/** Matches that take a team from this one. A score can only change while none of them has a score. */
export function laterMatches(d: TData, id: string): TMatch[] {
  return d.matches.filter(m => [m.a, m.b].some(s => ('win' in s && s.win === id) || ('lose' in s && s.lose === id)))
}

/** Why a score cannot be entered or changed now, or null when it can. */
export function scoreBlock(d: TData, id: string, r = resolve(d)): string | null {
  const m = d.matches.find(x => x.id === id)
  if (!m) return 'That match is not in this tournament.'
  const x = r.get(id)!
  if (x.status === 'bye' || x.status === 'empty' || x.status === 'skipped') return 'This match is not played.'
  if (x.status === 'waiting') return 'Both teams for this match are not known yet.'
  if (m.stage === 'group' && bracketMade(d)) return 'The bracket has started, so group scores are locked. Undo the bracket first to change them.'
  if (m.score) {
    const after = laterMatches(d, id).find(n => n.score)
    if (after) return `The next match already has a score. Clear that score first.`
  }
  return null
}

/** A plain check on a typed score. Pickleball has no ties. */
export function scoreProblem(a: number, b: number): string | null {
  if (![a, b].every(n => Number.isInteger(n) && n >= 0 && n <= T_LIMITS.score)) return `Scores are whole numbers from 0 to ${T_LIMITS.score}.`
  if (a === b) return 'A game cannot end in a tie. Check the score.'
  return null
}

// ---- names for screens ----------------------------------------------------------------

export function roundName(d: TData, m: TMatch): string {
  if (m.stage === 'group') return `Round ${m.round}`
  if (m.side === 'F') return m.ifNeeded ? 'Final, game 2' : isDouble(d.format) ? 'Grand final' : 'Final'
  const rounds = Math.max(...d.matches.filter(x => x.side === m.side).map(x => x.round))
  if (m.side === 'L') return m.round === rounds ? 'Losers final' : `Losers round ${m.round}`
  const left = rounds - m.round
  if (left === 0) return isDouble(d.format) ? 'Winners final' : 'Final'
  if (left === 1) return 'Semifinals'
  if (left === 2) return 'Quarterfinals'
  return `Round ${m.round}`
}

export function formatLine(d: TData): string {
  const parts = [T_FORMAT_LABEL[d.format]]
  if (hasGroups(d.format) && d.groups.length > 1) parts.push(`${d.groups.length} groups`)
  if (hasGroups(d.format) && hasBracket(d.format)) parts.push(`top ${d.advance} go on`)
  parts.push(`games to ${d.target}`)
  return parts.join(' · ')
}
