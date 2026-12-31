import type { PointPart } from '@/domain/elo'
import type { StarRank } from '@/domain/stars'
import type { Streak } from '@/domain/streak'
/** Shapes the API returns (times are epoch milliseconds), plus adapters to the domain types used by stats. */
import type { CompetitionMode, Explanation, Gender, Match, MatchFormat, MatchPlayer, Player, QueueState, RatingHistory, Role, Settings, Team } from '@/domain/types'
import type { Result } from '@/domain/stats'
import type { DrawnFor } from '@/domain/courtRules'

export interface PlayerRow {
  id: string; display_name: string; gender: Gender; initial_rating: number; current_rating: number
  archived_at: number | null; created_at: number; email?: string | null; phone?: string | null
  ranked_games: number; ranked_wins: number; has_account?: boolean; photo_key?: string | null
  /** star rank, replayed from ranked games */
  star?: StarRank
}
export interface CourtRow { id: string; name: string; display_order: number; active: number }
export interface SessionRow {
  id: string; title: string; starts_at: number; ends_at: number | null; state: 'active' | 'closed' | 'draft'
  competition_mode: CompetitionMode; default_format: MatchFormat; ranked_default: number; target_points: number; queue_revision: number
  location?: string | null; checkin_key?: string
}
export interface SessionCourtRow { id: string; court_id: string; available: number; display_order: number; name: string }
export interface QueueRow {
  player_id: string; state: QueueState; checked_in_at: number; eligible_since: number; queue_order: number
  games_played: number; bypass_count: number; total_wait_seconds: number; reserved_match_id: string | null
}
export interface MatchRow {
  id: string; session_id: string; session_court_id: string; proposal_id: string | null; format: MatchFormat; mode: CompetitionMode
  ranked: number; target_points: number; status: 'assigned' | 'in_progress' | 'completed' | 'cancelled'
  score_a: number; score_b: number; winning_team: Team | null; version: number
  assigned_at: number; started_at: number | null; ended_at: number | null; cancel_reason: string | null; override_reason?: string | null
  court_name?: string; session_title?: string
}
export interface MatchPlayerRow {
  match_id: string; player_id: string; team: Team; rating_before: number; rating_after: number | null; rating_delta: number | null
  wait_seconds: number; active?: number
  /** JSON list of fixed points parts, like [{"k":"win","label":"Win","pts":10}]. Missing for games before fixed points. */
  rating_parts?: string | null
  /** stars this game gave (+1, +2) or took (−1), or 0 for a close loss. Ranked games only. */
  star_delta?: number
}
/** The fixed points breakdown of one player's game, or an empty list for older games. */
export function partsOf(x: { rating_parts?: string | null }): PointPart[] {
  if (!x.rating_parts) return []
  try { const v = JSON.parse(x.rating_parts); return Array.isArray(v) ? v as PointPart[] : [] } catch { return [] }
}
export interface ProposalRow {
  id: string; session_id: string; format: MatchFormat; mode: CompetitionMode; team_a: string[]; team_b: string[]
  explanation: Explanation & DrawnFor & { bypassed?: string[]; rule?: string; court_name?: string }; override_reason: string | null; created_at: number; expires_at: number
}
export interface ClubState {
  club: { id: string; name: string; slug: string; timezone: string; public_visibility: boolean; created_at: number
    listed: boolean; area: string | null; about: string | null; join_policy: 'request' | 'open' }
  settings: Omit<Settings, 'club_id'>
  me: { role: Role; label: string; code_id: string; player_id: string | null; streak?: Streak | null }
  schedule: ScheduledGame[]; join_requests: JoinRequest[]; members: ClubMember[]; link_invites?: LinkInvite[]
  players: PlayerRow[]; courts: CourtRow[]; sessions: SessionRow[]
  live: null | {
    session: SessionRow & { config: { [k: string]: unknown; serve?: Record<string, unknown>; claims?: Record<string, ScoreClaim>; pairs?: unknown } }
    courts: SessionCourtRow[]; queue: QueueRow[]; matches: MatchRow[]; match_players: MatchPlayerRow[]; proposal: ProposalRow | null
    /** Confirmed sign-ups of the game on now, for check-in. */
    signups?: Signup[]
    /** Price of the game on now, if it has a sign-up page: 0 means free. */
    event_fee?: number | null
  }
  /** Each player's DUPR ID, admins only. */
  dupr_ids?: Record<string, string>
  /** The last recount of ratings, and whether it can still be undone. Admins only. */
  recount?: { at: number; can_undo: boolean } | null
  /** Club news from the admins. Pinned first, then newest. Older servers send none. */
  announcements?: Announcement[]
  seq: number; server_time: number
}
export interface Announcement { id: string; title: string; body: string; pinned: boolean; at: number; by: string; session_id?: string; event_key?: string }
export interface ScheduledGame {
  id: string; title: string; scheduled_at: number; planned_end: number | null; location: string | null; capacity: number | null
  competition_mode: CompetitionMode; default_format: MatchFormat; config: Record<string, number>
  going: { name: string; player_id: string | null; photo_key?: string | null }[]; going_count: number; i_am_going: boolean
  /** The game's sign-up page, if it has one (older servers send none). */
  event?: GameEvent; signups?: Signup[]
}
export interface GameEvent { share_key: string; fee: number; details: string | null; map_url: string | null; guests_max: number }
/** A player account's place on a game's list. paid, notes and guest names are for organizers only. */
export interface Signup { id: string; member_id: string; name: string; photo_key: string | null; guests: number; guest_names: string[]; note: string | null; status: 'pending' | 'confirmed'; paid: boolean; player_id: string | null; checked_in: boolean; at: number }
export type MemberGender = 'male' | 'female' | 'lgbt' | 'unspecified'
export type Level = 'beginner' | 'novice' | 'intermediate' | 'advanced'
export interface JoinRequest { id: string; display_name: string; username: string; area: string | null; gender: MemberGender; level: Level; photo_key: string | null; message: string | null; requested_at: number; claim_id?: string | null; claim_name?: string | null; claim_rating?: number | null }
export interface LinkInvite { player_id: string; invited_at: number; display_name: string; username: string }
export interface ClubMember { id: string; display_name: string; username: string; area: string | null; gender: MemberGender; player_id: string | null; photo_key: string | null; decided_at: number | null; signed_out?: number }
export interface Results { matches: MatchRow[]; match_players: MatchPlayerRow[]; rating_history: (Omit<RatingHistory, 'created_at' | 'club_id'> & { created_at: number; note?: string | null })[] }

const iso = (n: number | null | undefined) => (n == null ? null : new Date(n).toISOString())

export function toPlayer(p: PlayerRow): Player {
  return { id: p.id, club_id: '', display_name: p.display_name, gender: p.gender, initial_rating: p.initial_rating, current_rating: p.current_rating,
    archived_at: iso(p.archived_at), created_at: iso(p.created_at)!, photo_key: p.photo_key ?? null }
}
export function toResults(r: Results): Result[] {
  const by = new Map<string, MatchPlayer[]>()
  for (const mp of r.match_players) {
    const list = by.get(mp.match_id) ?? []
    list.push({ id: `${mp.match_id}:${mp.player_id}`, club_id: '', match_id: mp.match_id, session_id: '', player_id: mp.player_id, team: mp.team,
      rating_before: mp.rating_before, rating_after: mp.rating_after, rating_delta: mp.rating_delta, wait_seconds: mp.wait_seconds, active: false, prior_eligible_since: '', star_delta: mp.star_delta })
    by.set(mp.match_id, list)
  }
  return r.matches.map(m => ({
    match: { id: m.id, club_id: '', session_id: m.session_id, session_court_id: m.session_court_id, proposal_id: m.proposal_id ?? null, format: m.format, mode: m.mode,
      ranked: !!m.ranked, target_points: m.target_points, status: m.status, score_a: m.score_a, score_b: m.score_b, winning_team: m.winning_team, version: m.version ?? 0,
      assigned_at: iso(m.assigned_at)!, started_at: iso(m.started_at), ended_at: iso(m.ended_at), cancel_reason: m.cancel_reason } satisfies Match,
    players: by.get(m.id) ?? [],
  }))
}
export function toHistory(r: Results): RatingHistory[] {
  return r.rating_history.map(h => ({ ...h, club_id: '', created_at: iso(h.created_at)! }))
}

/** A score a player sent from the court, waiting for a player on the other team to confirm. */
export interface ScoreClaim { team: 'A' | 'B'; by: string; name: string; score_a: number; score_b: number; version: number; at: number }
