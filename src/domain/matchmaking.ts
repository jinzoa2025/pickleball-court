import { mulberry32 } from './rng'
/**
 * Fair random matchmaking, algorithm "mm-1". This file is the only copy of the rules (the old Supabase SQL
 * mirror is gone): the Cloudflare server, the on-device demo, tests and the "Why these teams?" sheet all use it.
 * Court rules (src/domain/courtRules.ts) narrow the waiting players before these rules run.
 */
import type { CompetitionMode, Gender, MatchFormat, SplitScore, Team } from './types'
import { expectedScore } from './elo'

export interface QueueCandidate {
  id: string; name: string; gender: Gender; rating: number
  eligible_since: number /* epoch ms */; games_played: number; queue_order: number; bypass_count: number
}
export interface HistoryMatch { id: string; ended_at: number; players: { player_id: string; team: Team }[] }
export interface MatchConfig {
  skill_weight: number; partner_weight: number; opponent_weight: number; competitive_skill_weight: number
  repeat_window: number; near_best_tolerance: number; competitive_tolerance: number; max_bypasses: number
  /** Extra waiting players (beyond the 4 needed) that balanced/competitive draws may consider to avoid repeat pairings. 0 = strict queue. */
  lookahead: number
  /** Cost of letting one higher-priority player wait one more game (they become mandatory next time). */
  skip_weight: number
  /** Always pair: two players who always play on the same team when both are waiting. Kept in the session config. */
  pairs?: unknown
  /** Winners vs winners: after a game, winners are drawn against winners and losers against losers. Kept in the session config. */
  winners?: unknown
  /** In winners vs winners, partners who won (or lost) together stay a team. On unless set to false. */
  winners_keep_teams?: unknown
}

/** A waiting player's last finished game in this session, for winners vs winners. */
export interface LastResult { won: boolean; partner: string | null; match: string }

/** Each paired player mapped to their partner. Bad entries are ignored. */
export function pairMap(pairs: unknown): Map<string, string> {
  const m = new Map<string, string>()
  if (!Array.isArray(pairs)) return m
  for (const p of pairs) {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || typeof p[1] !== 'string' || p[0] === p[1]) continue
    if (m.has(p[0]) || m.has(p[1])) continue
    m.set(p[0], p[1]); m.set(p[1], p[0])
  }
  return m
}

/** Can these two be partners in this format? */
function canPartner(format: MatchFormat, x: Gender, y: Gender): boolean {
  switch (format) {
    case 'open': return true
    case 'mixed': return x !== 'unspecified' && y !== 'unspecified' && x !== y
    case 'mens': return x === 'male' && y === 'male'
    case 'womens': return x === 'female' && y === 'female'
    case 'gender_separated': return x === y && x !== 'unspecified'
  }
}

/**
 * Always pair: a pair joins the line as one unit, at the place of whichever partner is further ahead.
 * The four are the units nearest the front that fill the game exactly. When a pair does not fit in the
 * room left, the next single player is taken and the pair stays at the front for the next game.
 * Returns null when no waiting pair is involved, or when no four fit, so the normal draw runs.
 */
export function pickWithPairs(players: QueueCandidate[], format: MatchFormat, maxBypasses: number, pairs: Map<string, string>): QuartetResult | null {
  if (!pairs.size) return null
  const ordered = priorityOrder(players, maxBypasses)
  const byId = new Map(ordered.map(p => [p.id, p]))
  const first = ordered.find(p => p.gender !== 'unspecified')?.gender
  const fmts: MatchFormat[] = format === 'gender_separated' ? (first === 'female' ? ['womens', 'mens'] : ['mens', 'womens']) : [format]
  for (const fmt of fmts) {
    const allow = (g: Gender) => fmt === 'open' || (fmt === 'mixed' ? g !== 'unspecified' : g === (fmt === 'mens' ? 'male' : 'female'))
    const used = new Set<string>()
    const units: QueueCandidate[][] = []
    for (const p of ordered) {
      if (used.has(p.id) || !allow(p.gender)) continue
      const q = byId.get(pairs.get(p.id) ?? '')
      const unit = q && !used.has(q.id) && allow(q.gender) && canPartner(fmt, p.gender, q.gender) ? [p, q] : [p]
      unit.forEach(u => used.add(u.id)); units.push(unit)
    }
    if (!units.some(u => u.length === 2)) continue
    const fits = (pick: QueueCandidate[]) => {
      if (pick.length !== 4) return false
      if (fmt !== 'mixed') return true
      return pick.filter(p => p.gender === 'male').length === 2 && pick.filter(p => p.gender === 'female').length === 2
    }
    const rank = new Map(ordered.map((p, i) => [p.id, i]))
    const head = units.slice(0, 10)
    let best: { ids: string[]; cost: number } | null = null
    const walk = (i: number, pick: QueueCandidate[]) => {
      if (pick.length >= 4) {
        if (!fits(pick)) return
        const cost = pick.reduce((n, p) => n + rank.get(p.id)!, 0)
        if (!best || cost < best.cost) best = { ids: pick.map(p => p.id), cost }
        return
      }
      if (i === head.length) return
      if (pick.length + head[i].length <= 4) walk(i + 1, [...pick, ...head[i]])
      walk(i + 1, pick)
    }
    walk(0, [])
    const found = best as { ids: string[]; cost: number } | null
    if (!found) continue
    const ids = ordered.filter(p => found.ids.includes(p.id)).map(p => p.id)
    return { ok: true, ids, rule: 'first in line, keeping set pairs together' }
  }
  return null
}

/** Splits that keep every set pair in the four on the same team. All splits when none do. */
function keepPairs(splits: SplitScore[], pairs: Map<string, string>): SplitScore[] {
  if (!pairs.size) return splits
  const ok = splits.filter(s => [s.team_a, s.team_b].every(t => t.every(id => { const q = pairs.get(id); return !q || t.includes(q) || ![...s.team_a, ...s.team_b].includes(q) })))
  return ok.length ? ok : splits
}

/** Players who joined the line this close together count as one group, so the draw may mix them. */
export const SAME_GROUP_MS = 60_000
/** Cost of each recent game two of the four already shared, used only when mixing groups. */
const MIX_WEIGHT = 10

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Effective queue priority: mandatory (bypassed too often) first, then longest wait, fewest games, check-in order. */
export function priorityOrder<T extends QueueCandidate>(players: T[], maxBypasses: number): T[] {
  return [...players].sort((x, y) =>
    Number(y.bypass_count >= maxBypasses) - Number(x.bypass_count >= maxBypasses) ||
    x.eligible_since - y.eligible_since || x.games_played - y.games_played || x.queue_order - y.queue_order || cmp(x.id, y.id))
}

export type QuartetResult = { ok: true; ids: string[]; rule: string } | { ok: false; reason: string; wait?: boolean }

export function pickQuartet(players: QueueCandidate[], format: MatchFormat, maxBypasses: number): QuartetResult {
  const ordered = priorityOrder(players, maxBypasses)
  const all = ordered.map(p => p.id)
  const men = ordered.filter(p => p.gender === 'male').map(p => p.id)
  const women = ordered.filter(p => p.gender === 'female').map(p => p.id)
  const first = ordered.find(p => p.gender !== 'unspecified')?.gender
  const unspecified = ordered.length - men.length - women.length
  const note = unspecified ? ` ${unspecified} waiting with gender not set can only play open doubles.` : ''
  switch (format) {
    case 'open':
      return all.length >= 4 ? { ok: true, ids: all.slice(0, 4), rule: 'first 4 waiting players' }
        : { ok: false, reason: `Open doubles needs 4 waiting players. ${all.length} waiting.` }
    case 'mixed':
      return men.length >= 2 && women.length >= 2 ? { ok: true, ids: [...men.slice(0, 2), ...women.slice(0, 2)], rule: 'earliest 2 men + earliest 2 women' }
        : { ok: false, reason: `Mixed doubles needs 2 men and 2 women waiting. ${men.length} ${men.length === 1 ? 'man' : 'men'} and ${women.length} ${women.length === 1 ? 'woman' : 'women'} waiting.${note}` }
    case 'mens':
      return men.length >= 4 ? { ok: true, ids: men.slice(0, 4), rule: 'earliest 4 men' }
        : { ok: false, reason: `Men's doubles needs 4 men waiting. ${men.length} waiting.${note}` }
    case 'womens':
      return women.length >= 4 ? { ok: true, ids: women.slice(0, 4), rule: 'earliest 4 women' }
        : { ok: false, reason: `Women's doubles needs 4 women waiting. ${women.length} waiting.${note}` }
    case 'gender_separated':
      if (first === 'male' && men.length >= 4) return { ok: true, ids: men.slice(0, 4), rule: 'earliest same-gender group (men)' }
      if (first === 'female' && women.length >= 4) return { ok: true, ids: women.slice(0, 4), rule: 'earliest same-gender group (women)' }
      if (men.length >= 4) return { ok: true, ids: men.slice(0, 4), rule: 'earliest same-gender group (men)' }
      if (women.length >= 4) return { ok: true, ids: women.slice(0, 4), rule: 'earliest same-gender group (women)' }
      return { ok: false, reason: `Same-gender doubles needs 4 men or 4 women waiting. ${men.length} men and ${women.length} women waiting.${note}` }
  }
}

export type PairHistory = Map<string, [same: number, opp: number]>
const key = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`)

/** Teammate/opponent counts among ids over the last `window` completed club matches involving any of them. */
export function pairHistory(history: HistoryMatch[], ids: string[], window: number): PairHistory {
  const set = new Set(ids)
  const recent = history.filter(m => m.players.some(p => set.has(p.player_id)))
    .sort((a, b) => b.ended_at - a.ended_at || cmp(a.id, b.id)).slice(0, Math.max(0, window))
  const h: PairHistory = new Map()
  for (const m of recent) {
    const ps = m.players.filter(p => set.has(p.player_id))
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const k = key(ps[i].player_id, ps[j].player_id)
      const cur = h.get(k) ?? [0, 0]
      if (ps[i].team === ps[j].team) cur[0]++; else cur[1]++
      h.set(k, cur)
    }
  }
  return h
}
const same = (h: PairHistory, x: string, y: string) => h.get(key(x, y))?.[0] ?? 0
const opp = (h: PairHistory, x: string, y: string) => h.get(key(x, y))?.[1] ?? 0

export function scoreSplit(h: PairHistory, a: string[], b: string[], ra: number[], rb: number[], mode: CompetitionMode, cfg: MatchConfig): SplitScore {
  const avg_a = (ra[0] + ra[1]) / 2, avg_b = (rb[0] + rb[1]) / 2, gap = Math.abs(avg_a - avg_b)
  const partner_repeats = same(h, a[0], a[1]) + same(h, b[0], b[1])
  const opponent_repeats = opp(h, a[0], b[0]) + opp(h, a[0], b[1]) + opp(h, a[1], b[0]) + opp(h, a[1], b[1])
  const w = mode === 'competitive' ? cfg.competitive_skill_weight : mode === 'balanced' ? cfg.skill_weight : 0
  const cost = mode === 'pure_random' ? 0 : w * gap + cfg.partner_weight * partner_repeats + cfg.opponent_weight * opponent_repeats
  return { team_a: a, team_b: b, avg_a, avg_b, gap, partner_repeats, opponent_repeats, cost,
           win_prob_a: Math.round(expectedScore(avg_a, avg_b) * 10000) / 10000 }
}

export function formatFits(format: MatchFormat, ga: Gender[], gb: Gender[]): boolean {
  const all = [...ga, ...gb]
  switch (format) {
    case 'open': return true
    case 'mens': return all.every(g => g === 'male')
    case 'womens': return all.every(g => g === 'female')
    case 'mixed': return [ga, gb].every(t => t.includes('male') && t.includes('female'))
    case 'gender_separated': return all.every(g => g === 'male') || all.every(g => g === 'female')
  }
}

export interface ProposeInput {
  players: QueueCandidate[]; format: MatchFormat; mode: CompetitionMode; cfg: MatchConfig
  history: HistoryMatch[]; seed: number
  /** Reshuffle: the team splits already shown for these players, newest first. The draw shows a different split,
   *  the fairest one not yet shown, so pressing Reshuffle again walks through every way to pair the same four. */
  avoid?: { team_a: string[]; team_b: string[] } | { team_a: string[]; team_b: string[] }[] | null
  /** Winners vs winners: each waiting player's last game this session. Leave out for a normal draw. */
  results?: Map<string, LastResult> | null
  /** Winners vs winners: a game is still on court, so more winners or losers will join the line soon. */
  moreComing?: boolean
}
export type ProposeResult =
  | { ok: true; quartet: string[]; rule: string; skipped: string[]; chosen: SplitScore; candidates: SplitScore[]; all: SplitScore[]; best: number; tolerance: number }
  | { ok: false; reason: string; wait?: boolean }

const sameSet = (x: string[], y: string[]) => x.length === y.length && x.every(v => y.includes(v))

function splitsFor(ids: string[], byId: Map<string, QueueCandidate>, inp: ProposeInput, pm: Map<string, string>): SplitScore[] {
  const r = ids.map(id => byId.get(id)!.rating), g = ids.map(id => byId.get(id)!.gender)
  const h = pairHistory(inp.history, ids, inp.cfg.repeat_window)
  const splits: SplitScore[] = []
  for (let k = 1; k <= 3; k++) {
    const rest = [1, 2, 3].filter(i => i !== k)
    if (formatFits(inp.format, [g[0], g[k]], rest.map(i => g[i])))
      splits.push(scoreSplit(h, [ids[0], ids[k]], rest.map(i => ids[i]), [r[0], r[k]], rest.map(i => r[i]), inp.mode, inp.cfg))
  }
  return keepPairs(splits, pm)
}

function combos<T>(xs: T[], k: number): T[][] {
  if (k === 0) return [[]]
  if (xs.length < k) return []
  const [h, ...t] = xs
  return [...combos(t, k - 1).map(c => [h, ...c]), ...combos(t, k)]
}

/**
 * Look-ahead: with strict queue order, four players who finish together come back together and get drawn together
 * again all night. Balanced and competitive draws may therefore look a few places further down the queue to mix
 * groups. The longest-waiting player of each slot always plays, mandatory players always play, and every player
 * passed over gets a bypass, so nobody waits more than max_bypasses extra games.
 */
type Chosen = (QuartetResult & { skipped?: string[]; lookahead_cost?: number; wait?: boolean }) & { pairs?: Map<string, string> }

export function chooseQuartet(inp: ProposeInput): Chosen {
  const set = pairMap(inp.cfg.pairs)
  if (!inp.results) return { ...chooseCore(inp, set), pairs: set }
  return winnersDraw(inp, inp.results, set)
}

/** Teams from the last game stay together: both partners waiting, both last played in that same game, neither in a set pair. */
export function teamPairs(results: Map<string, LastResult>, set: Map<string, string>): Map<string, string> {
  const m = new Map(set)
  for (const [id, r] of results) {
    const q = r.partner
    if (!q || m.has(id) || m.has(q) || results.get(q)?.match !== r.match) continue
    m.set(id, q); m.set(q, id)
  }
  return m
}

/**
 * Winners vs winners. Winners from different courts are drawn together, and so are losers. Players who have not
 * played yet this session can join either. The line keeps its order: the group of whoever is first in line is tried
 * first, then the other group, so free courts never stand empty while people wait. Anyone passed over gets a bypass
 * as usual, and a player who was passed over too often must play next, in any group.
 * When neither group has four and a game is still on court, the draw waits for it. When nothing is on court, it mixes.
 */
function winnersDraw(inp: ProposeInput, results: Map<string, LastResult>, set: Map<string, string>): Chosen {
  const max = inp.cfg.max_bypasses
  const ordered = priorityOrder(inp.players, max)
  const tierOf = (id: string) => results.get(id)?.won
  const tiers: boolean[] = []
  for (const p of ordered) { const t = tierOf(p.id); if (t !== undefined && !tiers.includes(t)) tiers.push(t) }
  if (!tiers.length) return { ...chooseCore(inp, set), pairs: set }
  // reshuffling partners breaks up the old teams on purpose
  const keep = inp.cfg.winners_keep_teams !== false && !inp.avoid
  const pm = keep ? teamPairs(new Map([...results].filter(([id]) => inp.players.some(p => p.id === id))), set) : set
  for (const t of tiers) {
    const eligible = ordered.filter(p => { const x = tierOf(p.id); return x === undefined || x === t || p.bypass_count >= max })
    if (!eligible.some(p => tierOf(p.id) === t)) continue
    let r = chooseCore({ ...inp, players: eligible }, pm)
    // a player who must play next is never kept out by an old team staying together
    const must = eligible.filter(p => p.bypass_count >= max)
    if (r.ok && pm !== set && must.some(p => !(r as { ids: string[] }).ids.includes(p.id))) {
      const r2 = chooseCore({ ...inp, players: eligible }, set)
      if (r2.ok && must.every(p => r2.ids.includes(p.id))) r = r2
    }
    if (!r.ok || !r.ids.some(id => tierOf(id) === t)) continue
    return { ...r, rule: `${t ? 'winners play winners' : 'losers play losers'}, ${r.rule}`, skipped: bypassedIds(inp.players, r.ids, inp.format, max), pairs: pm }
  }
  if (inp.moreComing) {
    const next = ordered.find(p => tierOf(p.id) !== undefined)!
    const group = tierOf(next.id) ? 'winners' : 'losers'
    return { ok: false, wait: true, reason: `Winners vs winners: not enough ${group} are waiting yet. The next game to finish brings more. To play now, use Mix this once.` }
  }
  const r = chooseCore(inp, set)
  return r.ok ? { ...r, rule: `${r.rule}, mixed because nobody else is on court to wait for`, pairs: set } : { ...r, pairs: set }
}

function chooseCore(inp: ProposeInput, pm: Map<string, string>): QuartetResult & { skipped?: string[]; lookahead_cost?: number } {
  const paired = pickWithPairs(inp.players, inp.format, inp.cfg.max_bypasses, pm)
  if (!paired?.ok) return chooseFree(inp, pm)
  const withPair = paired.ids.some(id => paired.ids.includes(pm.get(id) ?? ''))
  const waiting = new Set(inp.players.map(p => p.id))
  const free = withPair ? null : chooseFree(inp, pm)
  // Use the normal draw only when it keeps every waiting pair whole.
  if (free?.ok && !free.ids.some(id => { const q = pm.get(id); return !!q && waiting.has(q) && !free.ids.includes(q) })) return free
  return { ...paired, skipped: bypassedIds(inp.players, paired.ids, inp.format, inp.cfg.max_bypasses) }
}

function chooseFree(inp: ProposeInput, pm: Map<string, string>): QuartetResult & { skipped?: string[]; lookahead_cost?: number } {
  const base = pickQuartet(inp.players, inp.format, inp.cfg.max_bypasses)
  const L = Math.max(0, Math.floor(inp.cfg.lookahead))
  if (!base.ok || inp.mode === 'pure_random' || L === 0) return base
  const ordered = priorityOrder(inp.players, inp.cfg.max_bypasses)
  const byId = new Map(inp.players.map(p => [p.id, p]))
  const baseGender = byId.get(base.ids[0])!.gender
  const fmt = inp.format === 'gender_separated' ? (baseGender === 'male' ? 'mens' : 'womens') : inp.format
  const classes: { pool: QueueCandidate[]; need: number }[] =
    fmt === 'open' ? [{ pool: ordered, need: 4 }]
    : fmt === 'mixed' ? [{ pool: ordered.filter(p => p.gender === 'male'), need: 2 }, { pool: ordered.filter(p => p.gender === 'female'), need: 2 }]
    : [{ pool: ordered.filter(p => p.gender === (fmt === 'mens' ? 'male' : 'female')), need: 4 }]
  // Three or more of the four at the front played their last game together: mostly the same group again.
  const lastGame = (id: string) => inp.history.filter(m => m.players.some(x => x.player_id === id)).sort((a, b) => b.ended_at - a.ended_at || cmp(a.id, b.id))[0]?.id
  const repeatGroup = (() => {
    const n = new Map<string, number>()
    for (const id of base.ids) { const g = lastGame(id); if (g) n.set(g, (n.get(g) ?? 0) + 1) }
    return Math.max(0, ...n.values()) >= 3
  })()
  const perClass = classes.map(c => {
    const extra = c.need === 2 ? Math.ceil(L / 2) : L
    let end = Math.min(c.pool.length, c.need + extra)
    // When mixing, everyone who came off court with the last player in view can be picked, not just the first few.
    if (repeatGroup) while (end < c.pool.length && Math.abs(c.pool[end].eligible_since - c.pool[end - 1].eligible_since) <= SAME_GROUP_MS) end++
    const pool = c.pool.slice(0, end)
    const required = pool.filter((p, i) => i === 0 || p.bypass_count >= inp.cfg.max_bypasses)
    if (required.length >= c.need) return [{ ids: required.slice(0, c.need).map(p => p.id), skip: 0 }]
    const optional = pool.filter(p => !required.includes(p))
    return combos(optional, c.need - required.length).map(extraPick => {
      const pick = [...required, ...extraPick]
      const last = Math.max(...pick.map(p => pool.indexOf(p)))
      const passed = pool.filter((p, i) => i < last && !pick.includes(p))
      // Never pass over someone who has played fewer games than a player we pick: equal play comes first.
      if (passed.some(p => pick.some(s => s.games_played > p.games_played))) return null
      // Never pass over someone who was already waiting when a player we pick joined the line
      // (for example someone who just came off court, or back from a rest). Mixing only happens inside one group.
      // Mix the groups: when the same four would play together again, one of them may sit one more game for
      // someone with the same number of games who just came off court. The one who sits is first next game.
      const later = (p: QueueCandidate) => pick.filter(s => s.eligible_since - p.eligible_since > SAME_GROUP_MS)
      // Passing someone who came off court at the same time is not a real skip: they share one place in line.
      const skippedOver = passed.filter(p => later(p).length > 0)
      const mix = repeatGroup && skippedOver.length === 1 && skippedOver[0].bypass_count === 0 && later(skippedOver[0]).length === 1 &&
        later(skippedOver[0])[0].games_played === skippedOver[0].games_played
      if (!mix && skippedOver.length) return null
      return { ids: pick.map(p => p.id), skip: mix ? 1 : passed.length }
    }).filter((c): c is { ids: string[]; skip: number } => c !== null)
  })
  let best: { ids: string[]; skip: number; total: number; order: number } | null = null
  let order = 0
  const walk = (i: number, ids: string[], skip: number) => {
    if (i === perClass.length) {
      const ranked = ordered.filter(p => ids.includes(p.id)).map(p => p.id)
      const splits = splitsFor(ranked, byId, inp, pm)
      if (!splits.length) return
      // When mixing, prefer the four who have shared the fewest recent games, so every group gets broken up in turn.
      const shared = repeatGroup ? [...pairHistory(inp.history, ranked, inp.cfg.repeat_window).values()].reduce((n, [a, b]) => n + a + b, 0) : 0
      const total = Math.min(...splits.map(s => s.cost)) + inp.cfg.skip_weight * skip + MIX_WEIGHT * shared
      if (!best || total < best.total - 1e-9) best = { ids: ranked, skip, total, order }
      order++
      return
    }
    for (const c of perClass[i]) walk(i + 1, [...ids, ...c.ids], skip + c.skip)
  }
  walk(0, [], 0)
  const chosen = best as { ids: string[]; skip: number; total: number } | null
  if (!chosen || chosen.skip === 0) return base
  const skipped = ordered.filter(p => !chosen.ids.includes(p.id) && bypassedIds(inp.players, chosen.ids, inp.format, inp.cfg.max_bypasses).includes(p.id)).map(p => p.id)
  return { ok: true, ids: chosen.ids, rule: `${base.rule}, ${repeatGroup ? 'mixing groups so the same four do not play together again' : `looking ${L} places further down the queue to avoid repeat pairings`}`, skipped, lookahead_cost: chosen.total }
}

/**
 * Re-draw names: pick a different four, but only among players who share the same place in line.
 * Anyone strictly ahead (waited longer, fewer games, or already passed over) still plays. Only the
 * players level with the last one picked can be swapped, so the line stays fair.
 * Returns null when nobody is level, so there is no fair other four.
 */
export function redrawQuartet(players: QueueCandidate[], format: MatchFormat, maxBypasses: number, seed: number, shown: string[][] = [], pairs: Map<string, string> = new Map()): { ids: string[]; pool: string[] } | null {
  const base = pickQuartet(players, format, maxBypasses)
  if (!base.ok) return null
  const ordered = priorityOrder(players, maxBypasses)
  const byId = new Map(players.map(p => [p.id, p]))
  const g0 = byId.get(base.ids[0])!.gender
  const fmt = format === 'gender_separated' ? (g0 === 'male' ? 'mens' : 'womens') : format
  const classes: { pool: QueueCandidate[]; picked: QueueCandidate[] }[] =
    fmt === 'open' ? [{ pool: ordered, picked: base.ids.map(i => byId.get(i)!) }]
    : fmt === 'mixed' ? (['male', 'female'] as const).map(g => ({ pool: ordered.filter(p => p.gender === g), picked: base.ids.map(i => byId.get(i)!).filter(p => p.gender === g) }))
    : [{ pool: ordered.filter(p => p.gender === (fmt === 'mens' ? 'male' : 'female')), picked: base.ids.map(i => byId.get(i)!) }]
  const level = (a: QueueCandidate, b: QueueCandidate) => a.games_played === b.games_played && Math.abs(a.eligible_since - b.eligible_since) <= SAME_GROUP_MS &&
    a.bypass_count < maxBypasses && b.bypass_count < maxBypasses
  const rnd = mulberry32(seed)
  const parts = classes.map(c => {
    const last = c.picked[c.picked.length - 1]
    const tied = c.pool.filter(p => level(p, last))
    const must = c.picked.filter(p => !tied.includes(p))
    return { must, tied, need: c.picked.length - must.length }
  })
  if (parts.every(x => x.tied.length <= x.need)) return null
  const pool = parts.flatMap(x => x.tied.map(p => p.id))
  const pick = () => parts.flatMap(x => {
    const t = [...x.tied]
    for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [t[i], t[j]] = [t[j], t[i]] }
    return [...x.must, ...t.slice(0, x.need)].map(p => p.id)
  })
  // a few tries for a four that was not shown just now, and that does not split a set pair who are both waiting
  const waitingIds = new Set(players.map(p => p.id))
  const splitsPair = (ids: string[]) => ids.some(id => { const q = pairs.get(id); return !!q && waitingIds.has(q) && !ids.includes(q) })
  let ids = pick()
  for (let i = 0; i < 40 && (splitsPair(ids) || shown.some(s => sameSet(s, ids))); i++) ids = pick()
  if (splitsPair(ids)) return null
  return { ids: ordered.filter(p => ids.includes(p.id)).map(p => p.id), pool }
}

export function propose(inp: ProposeInput): ProposeResult {
  if (!Number.isInteger(inp.seed) || inp.seed < 0) return { ok: false, reason: 'Seed must be a positive whole number' }
  const q = chooseQuartet(inp)
  if (!q.ok) return { ok: false, reason: q.reason, ...(q.wait ? { wait: true } : {}) }
  const byId = new Map(inp.players.map(p => [p.id, p]))
  const ids = q.ids
  const splits = splitsFor(ids, byId, inp, q.pairs ?? pairMap(inp.cfg.pairs))
  const best = Math.min(...splits.map(s => s.cost))
  const tolerance = inp.mode === 'competitive' ? inp.cfg.competitive_tolerance : inp.mode === 'balanced' ? inp.cfg.near_best_tolerance : 0
  let cands = splits.filter(s => s.cost <= best + tolerance + 1e-9)
  const shown = inp.avoid ? (Array.isArray(inp.avoid) ? inp.avoid : [inp.avoid]) : []
  const seen = (s: SplitScore, av: { team_a: string[]; team_b: string[] }) => sameSet(s.team_a, av.team_a) || sameSet(s.team_a, av.team_b)
  if (shown.length && splits.length > 1) {
    // Any split not shown yet, even a less even one, so Reshuffle always changes the partners.
    // Once every split was shown, start again from the one shown longest ago.
    let fresh = splits.filter(s => !shown.some(av => seen(s, av)))
    if (!fresh.length) fresh = splits.filter(s => !seen(s, shown[0]))
    if (fresh.length) {
      const top = Math.min(...fresh.map(s => s.cost))
      cands = fresh.filter(s => s.cost <= top + tolerance + 1e-9)
    }
  }
  const chosen = cands[inp.seed % cands.length]
  return { ok: true, quartet: ids, rule: q.rule, skipped: q.skipped ?? [], chosen, candidates: cands, all: splits, best, tolerance }
}

/** Waiting players who had higher priority than a selected player of the same slot class get +1 bypass. */
export function bypassedIds(players: QueueCandidate[], selected: string[], format: MatchFormat, maxBypasses: number): string[] {
  const ordered = priorityOrder(players, maxBypasses)
  const rank = new Map(ordered.map((p, i) => [p.id, i]))
  const genderClass = format === 'mixed' || format === 'mens' || format === 'womens'
  const sel = ordered.filter(p => selected.includes(p.id))
  return ordered.filter(x => !selected.includes(x.id) && (format === 'open' || x.gender !== 'unspecified') &&
    sel.some(y => rank.get(y.id)! > rank.get(x.id)! && (!genderClass || y.gender === x.gender))).map(x => x.id)
}
