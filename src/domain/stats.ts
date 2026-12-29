/** Rankings and analytics computed from stored, completed results only. Cancelled matches never count. */
import type { Gender, Match, MatchFormat, MatchPlayer, Player, RatingHistory } from './types'
import { divisionOf, type Division } from './elo'
import type { StarRank } from './stars'

export interface Result { match: Match; players: MatchPlayer[] }
export interface Period { from?: number; to?: number }
const t = (s: string | null) => (s ? Date.parse(s) : 0)
const inPeriod = (ms: number, p: Period) => (p.from == null || ms >= p.from) && (p.to == null || ms < p.to)

export function completed(results: Result[], p: Period = {}): Result[] {
  return results.filter(r => r.match.status === 'completed' && inPeriod(t(r.match.ended_at), p))
    .sort((a, b) => t(a.match.ended_at) - t(b.match.ended_at) || (a.match.id < b.match.id ? -1 : 1))
}

export interface Record_ { games: number; wins: number; losses: number }
export interface PlayerStats {
  player_id: string; games: number; wins: number; losses: number
  ranked_games: number; ranked_wins: number; ranked_losses: number; casual_games: number
  ranked_win_rate: number | null; point_diff: number
  current_streak: { kind: 'W' | 'L'; n: number } | null; longest_win_streak: number
  by_format: Partial<Record<MatchFormat, Record_>>
  partners: (Record_ & { id: string })[]; opponents: (Record_ & { id: string })[]
  recent: { match: Match; team: 'A' | 'B'; won: boolean; delta: number | null; partner: string[]; opp: string[] }[]
}

export function playerStats(playerId: string, results: Result[], p: Period = {}): PlayerStats {
  const s: PlayerStats = { player_id: playerId, games: 0, wins: 0, losses: 0, ranked_games: 0, ranked_wins: 0, ranked_losses: 0,
    casual_games: 0, ranked_win_rate: null, point_diff: 0, current_streak: null, longest_win_streak: 0, by_format: {},
    partners: [], opponents: [], recent: [] }
  const partners = new Map<string, Record_>(), opps = new Map<string, Record_>()
  let run = 0
  for (const r of completed(results, p)) {
    const me = r.players.find(x => x.player_id === playerId)
    if (!me) continue
    const won = r.match.winning_team === me.team
    const mine = me.team === 'A' ? r.match.score_a : r.match.score_b, theirs = me.team === 'A' ? r.match.score_b : r.match.score_a
    s.games++; s.point_diff += mine - theirs
    if (won) s.wins++; else s.losses++
    if (r.match.ranked) { s.ranked_games++; if (won) s.ranked_wins++; else s.ranked_losses++ } else s.casual_games++
    const f = (s.by_format[r.match.format] ??= { games: 0, wins: 0, losses: 0 }); f.games++; if (won) f.wins++; else f.losses++
    const partner = r.players.filter(x => x.team === me.team && x.player_id !== playerId).map(x => x.player_id)
    const opp = r.players.filter(x => x.team !== me.team).map(x => x.player_id)
    for (const [m, ids] of [[partners, partner], [opps, opp]] as const) for (const id of ids) {
      const c = m.get(id) ?? { games: 0, wins: 0, losses: 0 }; c.games++; if (won) c.wins++; else c.losses++; m.set(id, c)
    }
    if (s.current_streak && s.current_streak.kind === (won ? 'W' : 'L')) s.current_streak.n++
    else s.current_streak = { kind: won ? 'W' : 'L', n: 1 }
    run = won ? run + 1 : 0; s.longest_win_streak = Math.max(s.longest_win_streak, run)
    s.recent.unshift({ match: r.match, team: me.team, won, delta: me.rating_delta, partner, opp })
  }
  s.ranked_win_rate = s.ranked_games ? Math.round((s.ranked_wins / s.ranked_games) * 1000) / 10 : null
  const list = (m: Map<string, Record_>) => [...m].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.games - a.games || b.wins - a.wins || (a.id < b.id ? -1 : 1))
  s.partners = list(partners); s.opponents = list(opps); s.recent = s.recent.slice(0, 20)
  return s
}

type Rec = { id: string; games: number; wins: number; losses: number }
/** Partners you win most with: most wins over losses, then more games together. */
export const bestPartners = (l: Rec[]) => [...l].sort((a, b) => (b.wins - b.losses) - (a.wins - a.losses) || b.games - a.games || (a.id < b.id ? -1 : 1)).slice(0, 5)
/** Opponents you lose to most: most losses over wins against them, then more games. */
export const toughest = (l: Rec[]) => [...l].sort((a, b) => (b.losses - b.wins) - (a.losses - a.wins) || b.games - a.games || (a.id < b.id ? -1 : 1)).slice(0, 5)

export interface BoardRow {
  rank: number; player: Player; rating: number; division: Division; provisional: boolean
  /** points won minus points lost, across the ranked games on this board */
  star?: StarRank
  diff: number
  /** points this player's teams scored, and gave up, across the ranked games on this board */
  pf: number; pa: number
  wins: number; losses: number; games: number; win_rate: number | null; change: number
}
export interface BoardOptions { minGames: number; gender?: Gender | 'all'; format?: MatchFormat | 'all'; period?: Period; stars?: Map<string, StarRank> }

/**
 * Lifetime board ranks everyone with a ranked game by current Elo; provisional marks those under minGames.
 * The second list holds players with no ranked game yet.
 * A period board ranks by Elo change inside the period (from stored rating history), with the same minimum inside the period.
 */
export function leaderboard(players: Player[], results: Result[], history: RatingHistory[], o: BoardOptions): { ranked: BoardRow[]; provisional: BoardRow[]; metric: 'rating' | 'change' } {
  const period = o.period ?? {}
  const isPeriod = period.from != null || period.to != null
  const lifetimeRanked = new Map<string, number>()
  for (const r of completed(results)) if (r.match.ranked) for (const mp of r.players) lifetimeRanked.set(mp.player_id, (lifetimeRanked.get(mp.player_id) ?? 0) + 1)
  const scoped = completed(results, period).filter(r => r.match.ranked && (!o.format || o.format === 'all' || r.match.format === o.format))
  const rows: BoardRow[] = []
  for (const p of players) {
    if (p.archived_at) continue
    if (o.gender && o.gender !== 'all' && p.gender !== o.gender) continue
    let wins = 0, losses = 0, diff = 0, pf = 0, pa = 0
    for (const r of scoped) {
      const me = r.players.find(x => x.player_id === p.id); if (!me) continue
      if (r.match.winning_team === me.team) wins++; else losses++
      const mine = me.team === 'A' ? r.match.score_a : r.match.score_b, theirs = me.team === 'A' ? r.match.score_b : r.match.score_a
      pf += mine; pa += theirs; diff += mine - theirs
    }
    // with star ranks, a period board counts stars gained (the rating stays hidden, like a game's MMR)
    const starGain = o.stars ? scoped.reduce((a, r) => a + (r.players.find(x => x.player_id === p.id)?.star_delta ?? 0), 0) : null
    const change = starGain ?? history.filter(h => h.player_id === p.id && h.reason !== 'initial' && inPeriod(t(h.created_at), period)).reduce((a, h) => a + h.delta, 0)
    const games = wins + losses
    const star = o.stars?.get(p.id)
    rows.push({ rank: 0, player: p, rating: p.current_rating, division: star?.tier ?? divisionOf(p.current_rating), star,
      provisional: (lifetimeRanked.get(p.id) ?? 0) < o.minGames, wins, losses, games, diff, pf, pa,
      win_rate: games ? Math.round((wins / games) * 1000) / 10 : null, change })
  }
  // order inside a tie only: by name, so the list reads the same each time
  const tie = (a: BoardRow, b: BoardRow) => a.player.display_name.localeCompare(b.player.display_name) || (a.player.id < b.player.id ? -1 : 1)
  // a tie in the main value goes to the bigger point difference; only a tie in both shares a place, like 1st, 1st, 3rd
  const place = (rows: BoardRow[], value: (r: BoardRow) => number) =>
    rows.forEach((r, i) => (r.rank = i > 0 && value(rows[i - 1]) === value(r) && rows[i - 1].diff === r.diff ? rows[i - 1].rank : i + 1))
  if (!isPeriod) {
    // everyone who played a ranked game gets a place, 1st to last. Players still short of minGames keep their place
    // and carry provisional, so the board can mark them as new. Players with no ranked game yet have no place.
    const played = (r: BoardRow) => (lifetimeRanked.get(r.player.id) ?? 0) > 0
    // star rank first, like a game ladder; rating points break ties
    const sc = (r: BoardRow) => (r.star?.score ?? 0) * 10000 + r.rating
    const ranked = rows.filter(played).sort((a, b) => sc(b) - sc(a) || b.diff - a.diff || tie(a, b))
    place(ranked, sc)
    const provisional = rows.filter(r => !played(r)).sort((a, b) => b.rating - a.rating || tie(a, b))
    return { ranked, provisional, metric: 'rating' }
  }
  const ranked = rows.filter(r => r.games >= o.minGames).sort((a, b) => b.change - a.change || b.diff - a.diff || tie(a, b))
  place(ranked, r => r.change)
  return { ranked, provisional: rows.filter(r => r.games < o.minGames && r.games > 0).sort((a, b) => b.games - a.games || tie(a, b)), metric: 'change' }
}

export interface ClubSummary {
  players: number; active_players: number; games: number; ranked: number; casual: number; cancelled: number
  avg_wait_min: number | null; max_wait_min: number | null
  per_day: { day: string; games: number }[]; by_format: { format: MatchFormat; games: number }[]
  divisions: { division: Division; players: number }[]
}
export function clubSummary(players: Player[], results: Result[], timezone: string, p: Period = {}): ClubSummary {
  const done = completed(results, p)
  const cancelled = results.filter(r => r.match.status === 'cancelled' && inPeriod(t(r.match.ended_at), p)).length
  const waits = done.flatMap(r => r.players.map(x => x.wait_seconds))
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const days = new Map<string, number>(), formats = new Map<MatchFormat, number>()
  for (const r of done) {
    const d = fmt.format(new Date(t(r.match.ended_at))); days.set(d, (days.get(d) ?? 0) + 1)
    formats.set(r.match.format, (formats.get(r.match.format) ?? 0) + 1)
  }
  const active = new Set(done.flatMap(r => r.players.map(x => x.player_id)))
  const live = players.filter(x => !x.archived_at)
  const divs = new Map<Division, number>()
  for (const x of live) divs.set(divisionOf(x.current_rating), (divs.get(divisionOf(x.current_rating)) ?? 0) + 1)
  return {
    players: live.length, active_players: active.size, games: done.length, ranked: done.filter(r => r.match.ranked).length,
    casual: done.filter(r => !r.match.ranked).length, cancelled,
    avg_wait_min: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length / 6) / 10 : null,
    max_wait_min: waits.length ? Math.round(Math.max(...waits) / 6) / 10 : null,
    per_day: [...days].sort().map(([day, games]) => ({ day, games })),
    by_format: [...formats].map(([format, games]) => ({ format, games })),
    divisions: (['Warrior', 'Elite', 'Master', 'Grandmaster', 'Epic', 'Legend'] as Division[]).map(d => ({ division: d, players: divs.get(d) ?? 0 })),
  }
}

/** Rating line for one player from stored history (never today's rating applied backwards). */
export function ratingSeries(history: RatingHistory[], playerId: string) {
  return history.filter(h => h.player_id === playerId).sort((a, b) => t(a.created_at) - t(b.created_at) || String(a.id).localeCompare(String(b.id)))
    .map(h => ({ at: h.created_at, rating: h.rating_after, delta: h.delta, reason: h.reason }))
}
