import type { Gender } from '@/domain/types'

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('')
export const shortName = (name: string) => { const p = name.trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] }
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0')
export const pct = (n: number | null) => (n == null ? '—' : `${n.toFixed(n % 1 ? 1 : 0)}%`)
/** 1st, 2nd, 3rd, 4th, 11th, 21st */
export function ordinal(n: number) {
  const t = n % 100
  if (t >= 11 && t <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}
export const genderLabel: Record<Gender, string> = { male: 'Male', female: 'Female', unspecified: 'Not set' }

export function minutes(ms: number) {
  const m = Math.max(0, Math.floor(ms / 60_000))
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}
export function when(ms: number, tz?: string) {
  return new Intl.DateTimeFormat(undefined, { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms)
}
export function dayLabel(ms: number, tz?: string) {
  return new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(ms)
}
export function dayKey(ms: number, tz?: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
}

/** Path to a file in /public that works both on the real site and in a preview folder. */
export const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`

/** A price per player, like ₱180.00, or Free. */
export const peso = (n: number) => (n ? `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'Free')
