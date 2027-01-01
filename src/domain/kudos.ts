/** Kudos players give each other. Keys are stored in the database, so never rename one; change only its label. */
export type KudoKind = 'skill' | 'character'
export interface Kudo { key: string; label: string; kind: KudoKind }

export const KUDOS: readonly Kudo[] = [
  { key: 'serve', label: 'Serve', kind: 'skill' },
  { key: 'drive', label: 'Drive', kind: 'skill' },
  { key: 'drop', label: 'Drop', kind: 'skill' },
  { key: 'dink', label: 'Dink', kind: 'skill' },
  { key: 'defense', label: 'Defense', kind: 'skill' },
  { key: 'counter', label: 'Counter', kind: 'skill' },
  { key: 'flick', label: 'Flick', kind: 'skill' },
  { key: 'fast_hands', label: 'Fast hands', kind: 'skill' },
  { key: 'positivity', label: 'Positivity', kind: 'character' },
  { key: 'teamwork', label: 'Teamwork', kind: 'character' },
  { key: 'fair_play', label: 'Fair play', kind: 'character' },
  { key: 'patience', label: 'Patience', kind: 'character' },
  { key: 'cheerleader', label: 'Cheerleader', kind: 'character' },
  { key: 'entertainer', label: 'Entertainer', kind: 'character' },
  { key: 'organizer', label: 'Organizer', kind: 'character' },
]
export const KUDO_BY_KEY = new Map(KUDOS.map(k => [k.key, k]))

/** What one player's page shows: a count per kudo, biggest first, then in list order. */
export function kudoChips(counts: Record<string, number>): (Kudo & { n: number })[] {
  const order = new Map(KUDOS.map((k, i) => [k.key, i]))
  return KUDOS.map(k => ({ ...k, n: counts[k.key] ?? 0 })).filter(k => k.n > 0).sort((a, b) => b.n - a.n || order.get(a.key)! - order.get(b.key)!)
}

/** The club's calendar day for a moment, like 2027-01-01. Kudos reset each day at midnight club time. */
export function clubDay(at: number, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
    const get = (t: string) => parts.find(x => x.type === t)?.value ?? ''
    return `${get('year')}-${get('month')}-${get('day')}`
  } catch { return new Date(at).toISOString().slice(0, 10) }
}
