// Row shapes shared by the Supabase and on-device backends (snake_case = database columns).
export type Role = 'owner' | 'admin' | 'scorer' | 'player'
export type Gender = 'male' | 'female' | 'unspecified'
export type SessionState = 'draft' | 'active' | 'closed'
export type MatchFormat = 'open' | 'mixed' | 'mens' | 'womens' | 'gender_separated'
export type CompetitionMode = 'pure_random' | 'balanced' | 'competitive'
export type QueueState = 'waiting' | 'reserved' | 'playing' | 'resting' | 'left'
export type MatchStatus = 'assigned' | 'in_progress' | 'completed' | 'cancelled'
export type Team = 'A' | 'B'

export interface Club { id: string; name: string; slug: string; timezone: string; public_visibility: boolean; created_at: string }
export interface Settings {
  club_id: string; skill_weight: number; partner_weight: number; opponent_weight: number; competitive_skill_weight: number
  repeat_window: number; near_best_tolerance: number; competitive_tolerance: number; max_bypasses: number
  lookahead: number; skip_weight: number
  min_rank_games: number; k_factor: number; default_target: number
  /** Fixed rating points for ranked games: a set amount for a win or a loss, plus named extras. */
  pts_win: number; pts_loss: number; pts_upset: number; pts_big_win: number; pts_tough_loss: number; pts_close_loss: number
  /** A team rated this much higher (by pair average) counts as stronger, for the upset and tough loss extras. */
  upset_gap: number
  /** A win by this many points or more is a big win. */
  big_win_by: number
  rating_beginner: number; rating_novice: number; rating_intermediate: number; rating_advanced: number
  /** 1: players in a game may keep score and send the final score for the other team to confirm. 0: scorers only. */
  player_scoring: number
  /** 1: the club chat is on. 0: off. */
  chat_on: number
  /** 1: one check-in QR code for the club that never changes, so it can be printed once. 0: a new code for each session. */
  checkin_fixed: number
}
export interface Player {
  id: string; club_id: string; display_name: string; gender: Gender; initial_rating: number; current_rating: number
  archived_at: string | null; created_at: string
  /** Set when the player has an account with a profile photo. */
  photo_key?: string | null
}
export interface Court { id: string; club_id: string; name: string; display_order: number; active: boolean }
export interface Session {
  id: string; club_id: string; title: string; starts_at: string; ends_at: string | null; state: SessionState
  competition_mode: CompetitionMode; default_format: MatchFormat; ranked_default: boolean; target_points: number
  queue_revision: number
}
export interface SessionCourt { id: string; club_id: string; session_id: string; court_id: string; available: boolean; display_order: number }
export interface QueueEntry {
  id: string; club_id: string; session_id: string; player_id: string; state: QueueState; checked_in_at: string
  eligible_since: string; queue_order: number; games_played: number; bypass_count: number; total_wait_seconds: number
  reserved_match_id: string | null
}
export interface SplitScore {
  team_a: string[]; team_b: string[]; avg_a: number; avg_b: number; gap: number
  partner_repeats: number; opponent_repeats: number; cost: number; win_prob_a: number
}
export interface Explanation {
  algorithm: string; mode: CompetitionMode; format: MatchFormat; seed: number; candidates: number; best_cost: number; tolerance: number
  chosen: SplitScore
  players: { id: string; name: string; rating: number; gender: Gender; games_played: number; bypass_count: number; mandatory: boolean; waited_seconds: number }[]
}
export interface Proposal {
  id: string; club_id: string; session_id: string; format: MatchFormat; mode: CompetitionMode; team_a: string[]; team_b: string[]
  seed: number; explanation: Explanation; algorithm_version: string; eligibility_revision: number; override_reason: string | null
  status: 'open' | 'assigned' | 'stale' | 'superseded'; created_at: string; expires_at: string
}
export interface Match {
  id: string; club_id: string; session_id: string; session_court_id: string; proposal_id: string | null
  format: MatchFormat; mode: CompetitionMode; ranked: boolean; target_points: number; status: MatchStatus
  score_a: number; score_b: number; winning_team: Team | null; version: number
  assigned_at: string; started_at: string | null; ended_at: string | null; cancel_reason: string | null
}
export interface MatchPlayer {
  id: string; club_id: string; match_id: string; session_id: string; player_id: string; team: Team
  rating_before: number; rating_after: number | null; rating_delta: number | null; wait_seconds: number; active: boolean
  prior_eligible_since: string
  /** stars this ranked game gave or took, when the server sent them */
  star_delta?: number
}
export interface RatingHistory {
  id: number | string; club_id: string; player_id: string; match_id: string | null; rating_before: number; delta: number
  rating_after: number; reason: 'match' | 'admin_adjustment' | 'initial'; created_at: string
}

export const DEFAULT_SETTINGS: Omit<Settings, 'club_id'> = {
  skill_weight: 1, partner_weight: 35, opponent_weight: 8, competitive_skill_weight: 1.5, repeat_window: 12,
  near_best_tolerance: 20, competitive_tolerance: 10, max_bypasses: 1, lookahead: 2, skip_weight: 12, min_rank_games: 10, k_factor: 32, default_target: 11,
  pts_win: 10, pts_loss: 8, pts_upset: 5, pts_big_win: 3, pts_tough_loss: 3, pts_close_loss: 2, upset_gap: 100, big_win_by: 6,
  rating_beginner: 1200, rating_novice: 1300, rating_intermediate: 1400, rating_advanced: 1600,
  player_scoring: 1, chat_on: 1, checkin_fixed: 0,
}

export const FORMAT_LABEL: Record<MatchFormat, string> = {
  open: 'Open doubles', mixed: 'Mixed doubles', mens: "Men's doubles", womens: "Women's doubles", gender_separated: 'Same-gender doubles',
}
export const MODE_LABEL: Record<CompetitionMode, string> = {
  pure_random: 'Pure random', balanced: 'Balanced open play', competitive: 'Competitive open play',
}

/** Error raised by either backend. code mirrors the SQL message prefix. */
export class PHError extends Error {
  constructor(public code: 'PH_FORBIDDEN' | 'PH_NOT_FOUND' | 'PH_INVALID' | 'PH_CONFLICT' | 'PH_STALE' | 'PH_DUPLICATE_NAME' | 'PH_UNAVAILABLE' | 'PH_REQUEST_REUSED' | 'PH_AUTH' | 'PH_NETWORK' | 'PH_LIMIT' | 'PH_WAITING' | 'PH_FULL',
              message: string) { super(message); this.name = 'PHError' }
}
export function phErrorFromMessage(msg: string): PHError {
  const m = /^(PH_[A-Z_]+):\s*(.*)$/s.exec(msg)
  if (m) return new PHError(m[1] as PHError['code'], m[2])
  return new PHError('PH_NETWORK', msg)
}

/** The four starting levels, easiest first. Beginner is the default for anyone new. */
export const LEVELS = ['beginner', 'novice', 'intermediate', 'advanced'] as const
export type PlayLevel = typeof LEVELS[number]
export const LEVEL_NAMES: Record<PlayLevel, string> = { beginner: 'Beginner', novice: 'Novice', intermediate: 'Intermediate', advanced: 'Advanced' }
/** The starting rating for a level. Anything unknown counts as Beginner. */
export function levelRating(s: Pick<Settings, 'rating_beginner' | 'rating_novice' | 'rating_intermediate' | 'rating_advanced'>, level: unknown): number {
  return level === 'advanced' ? s.rating_advanced : level === 'intermediate' ? s.rating_intermediate : level === 'novice' ? (s.rating_novice ?? 1300) : s.rating_beginner
}
