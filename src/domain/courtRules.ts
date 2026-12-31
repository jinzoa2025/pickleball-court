/**
 * Court rules: the organizer can pin a court to one kind of game for the session, like
 * Court 1 beginners, Court 2 women's doubles, Court 3 men's doubles.
 * A rule is a format, a level band, or both. Rules are kept in the session config, so they need no new table.
 * The level comes from the hidden skill rating and the club's level ratings, so a beginner who keeps
 * winning moves up to the next band by themselves.
 */
import { FORMAT_LABEL, LEVELS, LEVEL_NAMES, type MatchFormat, type PlayLevel, type Settings } from './types'

export interface CourtRule { format: MatchFormat | null; min: PlayLevel | null; max: PlayLevel | null }
type LevelSettings = Pick<Settings, 'rating_novice' | 'rating_intermediate' | 'rating_advanced'>

const FORMATS: MatchFormat[] = ['open', 'mixed', 'mens', 'womens', 'gender_separated']
const isLevel = (x: unknown): x is PlayLevel => typeof x === 'string' && (LEVELS as readonly string[]).includes(x)

/** A clean rule, or null when it says nothing. Bad or empty parts are dropped. */
export function cleanRule(x: unknown): CourtRule | null {
  if (!x || typeof x !== 'object') return null
  const r = x as Record<string, unknown>
  const format = typeof r.format === 'string' && (FORMATS as string[]).includes(r.format) ? r.format as MatchFormat : null
  let min = isLevel(r.min) ? r.min : null, max = isLevel(r.max) ? r.max : null
  if (min && max && LEVELS.indexOf(min) > LEVELS.indexOf(max)) [min, max] = [max, min]
  if (min === 'beginner') min = null
  if (max === 'advanced') max = null
  return format || min || max ? { format, min, max } : null
}

/** Every court's rule in this session, by session court id. */
export function courtRules(config: unknown): Map<string, CourtRule> {
  const out = new Map<string, CourtRule>()
  const raw = config && typeof config === 'object' ? (config as Record<string, unknown>).court_rules : null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [id, v] of Object.entries(raw)) { const r = cleanRule(v); if (r) out.set(id, r) }
  return out
}

/** The level a hidden rating falls in, using the club's level ratings. */
export function levelOf(s: Partial<LevelSettings>, rating: number): PlayLevel {
  if (rating >= (s.rating_advanced ?? 1600)) return 'advanced'
  if (rating >= (s.rating_intermediate ?? 1400)) return 'intermediate'
  if (rating >= (s.rating_novice ?? 1300)) return 'novice'
  return 'beginner'
}

export const hasBand = (r: CourtRule | null | undefined) => !!r && (!!r.min || !!r.max)

/** Does a player with this rating fit the rule's level band? Always true with no band. */
export function fitsBand(r: CourtRule | null | undefined, s: Partial<LevelSettings>, rating: number): boolean {
  if (!hasBand(r)) return true
  const i = LEVELS.indexOf(levelOf(s, rating))
  return (!r!.min || i >= LEVELS.indexOf(r!.min)) && (!r!.max || i <= LEVELS.indexOf(r!.max))
}

const PLURAL: Record<PlayLevel, string> = { beginner: 'Beginners', novice: 'Novices', intermediate: 'Intermediates', advanced: 'Advanced' }

/** "Beginners", "Novice and up", "Up to Novice", "Novice to Intermediate". Empty with no band. */
export function bandLabel(r: CourtRule | null | undefined): string {
  if (!hasBand(r)) return ''
  const { min, max } = r!
  if (min && max) return min === max ? `${PLURAL[min]} only` : `${LEVEL_NAMES[min]} to ${LEVEL_NAMES[max]}`
  if (max) return max === 'beginner' ? 'Beginners only' : `Up to ${LEVEL_NAMES[max]}`
  return min === 'advanced' ? 'Advanced only' : `${LEVEL_NAMES[min!]} and up`
}

/** Short label for a court chip: "Beginners only", "Women's doubles", "Beginners only · Mixed doubles". */
export function ruleLabel(r: CourtRule | null | undefined): string {
  if (!r) return ''
  return [bandLabel(r), r.format ? FORMAT_LABEL[r.format] : ''].filter(Boolean).join(' · ')
}

/** The rating range a band covers, for the help text in the picker. */
export function bandRange(r: CourtRule, s: Partial<LevelSettings>): { from: number | null; below: number | null } {
  const start: Record<PlayLevel, number | null> = { beginner: null, novice: s.rating_novice ?? 1300, intermediate: s.rating_intermediate ?? 1400, advanced: s.rating_advanced ?? 1600 }
  const next: Record<PlayLevel, number | null> = { beginner: start.novice, novice: start.intermediate, intermediate: start.advanced, advanced: null }
  return { from: r.min ? start[r.min] : null, below: r.max ? next[r.max] : null }
}

export interface DrawnFor { court_id?: string | null; court_band?: { min: PlayLevel | null; max: PlayLevel | null } | null }
const sameBand = (a: { min: PlayLevel | null; max: PlayLevel | null } | null | undefined, b: { min: PlayLevel | null; max: PlayLevel | null } | null | undefined) =>
  (a?.min ?? null) === (b?.min ?? null) && (a?.max ?? null) === (b?.max ?? null)

/**
 * Can these teams start on a court with this rule? Null when they can, else the reason in plain words.
 * Teams drawn for a level band only start on a court with that same band, because players outside the
 * band were not in that draw and would be passed over unfairly on another court.
 */
export function cannotStart(rule: CourtRule | null | undefined, courtName: string, format: MatchFormat, ratings: number[], s: Partial<LevelSettings>, drawn?: DrawnFor | null): string | null {
  const band = drawn?.court_band && (drawn.court_band.min || drawn.court_band.max) ? drawn.court_band : null
  if (band && !sameBand(band, hasBand(rule) ? rule : null)) return `These teams were drawn for ${bandLabel({ format: null, ...band }).toLowerCase()}. Start them on that court, or draw again.`
  if (!rule) return null
  if (rule.format && rule.format !== format) return `${courtName} is for ${FORMAT_LABEL[rule.format]}. Draw for ${courtName} to fill it.`
  if (ratings.some(r => !fitsBand(rule, s, r))) return `${courtName} is for ${bandLabel(rule).toLowerCase()}, and not all 4 fit. Draw for ${courtName} to fill it.`
  return null
}
