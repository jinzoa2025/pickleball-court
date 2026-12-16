import { PHError } from '../domain/types'
import type { DB, Stmt } from './db'

export const err = (code: PHError['code'], message: string) => new PHError(code, message)

export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}
/** Check-in code in the QR link: 12 lowercase letters and digits (60 random bits), short so the QR code stays easy to scan. */
export function newCheckinKey(): string {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), x => abc[x & 31]).join('')
}
export const CHECKIN_KEY = /^(?:[a-z0-9]{12}|[a-f0-9]{32})$/
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** Access code like PH-7KQM-2XWP-RT9C-HV4N (80 random bits). */
export function newAccessCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  const chars = Array.from(b, x => B32[x & 31])
  return `PH-${[0, 4, 8, 12].map(i => chars.slice(i, i + 4).join('')).join('-')}`
}
export function normalizeCode(code: string) { return code.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^PH/, '') }
export function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(d), x => x.toString(16).padStart(2, '0')).join('')
}
export function safeEqual(a: string, b: string) {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}
export const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
export const cleanName = (s: string) => s.trim().replace(/\s+/g, ' ')

export const parse = <T>(s: unknown, fallback: T): T => { try { return typeof s === 'string' ? JSON.parse(s) : fallback } catch { return fallback } }

// ---- input checks ----------------------------------------------------------
export function str(v: unknown, field: string, min = 1, max = 80): string {
  if (typeof v !== 'string' || cleanName(v).length < min || cleanName(v).length > max) throw err('PH_INVALID', `${field} must be ${min} to ${max} characters.`)
  return cleanName(v)
}
export function optStr(v: unknown, field: string, max = 120): string | null {
  if (v == null || v === '') return null
  if (typeof v !== 'string' || v.trim().length > max) throw err('PH_INVALID', `${field} is too long.`)
  return v.trim()
}
export function int(v: unknown, field: string, min: number, max: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw err('PH_INVALID', `${field} must be a whole number from ${min} to ${max}.`)
  return n
}
export function oneOf<T extends string>(v: unknown, field: string, values: readonly T[]): T {
  if (typeof v !== 'string' || !values.includes(v as T)) throw err('PH_INVALID', `${field} must be one of: ${values.join(', ')}.`)
  return v as T
}
export function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') throw err('PH_INVALID', `${field} must be true or false.`)
  return v
}
export function idArg(v: unknown, field: string): string {
  if (typeof v !== 'string' || !/^[a-f0-9]{32}$/.test(v)) throw err('PH_INVALID', `${field} is not a valid id.`)
  return v
}
export function requestId(v: unknown): string | null {
  if (v == null) return null
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(v)) throw err('PH_INVALID', 'request_id must be 8 to 64 letters, digits, - or _.')
  return v
}

export const FORMATS = ['open', 'mixed', 'mens', 'womens', 'gender_separated'] as const
export const MODES = ['pure_random', 'balanced', 'competitive'] as const
export const GENDERS = ['male', 'female', 'unspecified'] as const
export const ROLES = ['owner', 'admin', 'scorer', 'player'] as const

export async function rows<T = Record<string, unknown>>(db: DB, sql: string, ...params: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...params).all<T>()).results
}
export async function row<T = Record<string, unknown>>(db: DB, sql: string, ...params: unknown[]): Promise<T | null> {
  return db.prepare(sql).bind(...params).first<T>()
}
export const st = (db: DB, sql: string, ...params: unknown[]): Stmt => db.prepare(sql).bind(...params)

/** Player accounts that can see and change every club and account on the site. Only @christianb. */
export const SITE_ADMINS = new Set(['16d0132e9e7ea4c9db172f6c1de3ccb6'])

// Club links that would read like part of the app, so nobody can take them.
export const RESERVED_SLUGS = new Set(['api', 'app', 'admin', 'administrator', 'me', 'find', 'q', 'site', 'assets', 'auth', 'c', 'club', 'clubs', 'demo', 'help', 'history', 'login', 'new', 'official',
  'picklehub', 'pickle-hub', 'play', 'players', 'rankings', 'root', 'settings', 'setup', 'signin', 'signup', 'static', 'support', 'system', 'test', 'www'])
