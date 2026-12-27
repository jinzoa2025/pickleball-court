import { PHError, type Role } from '@/domain/types'

export type Backend = 'cloud' | 'demo'
export interface Auth {
  backend: Backend; token: string; role: Role; label: string
  club: { id: string; name: string; slug: string }; expires_at: number
}
const KEY = 'picklehub.auth.v1'

export function loadAuth(): Auth | null {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Auth | null
    if (!a || typeof a.token !== 'string' || a.expires_at < Date.now()) return null
    return a
  } catch { return null }
}
export function saveAuth(a: Auth | null) {
  if (a) localStorage.setItem(KEY, JSON.stringify(a)); else localStorage.removeItem(KEY)
}

const MEMBER_KEY = 'picklehub.member.v1'
/**
 * Signs this device out of everything: the club sign-in and the player account.
 * Both server sign-ins are ended too, then the app reloads on the main page so nothing from the old sign-in stays in memory.
 */
export async function signOutEverything(): Promise<void> {
  const club = loadAuth()
  let mem: { backend?: Backend; token?: string } | null = null
  try { mem = JSON.parse(localStorage.getItem(MEMBER_KEY) ?? 'null') } catch { mem = null }
  saveAuth(null); localStorage.removeItem(MEMBER_KEY)
  await Promise.all([
    club ? api(club.backend, 'POST', '/api/auth/signout', {}, club.token).catch(() => {}) : null,
    mem?.token ? api(mem.backend ?? 'cloud', 'POST', '/api/me/signout', {}, mem.token).catch(() => {}) : null,
  ])
  location.replace('/')
}

async function send(backend: Backend, req: Request): Promise<Response> {
  if (backend === 'demo') {
    const { demoBackend } = await import('@/demo/backend')
    return (await demoBackend()).handle(req)
  }
  return fetch(req)
}

/** One call to the PickleHub API. Errors always come back as PHError with a plain message. */
export async function api<T>(backend: Backend, method: 'GET' | 'POST', path: string, body?: unknown, token?: string): Promise<T> {
  return (await apiReply<T>(backend, method, path, body, token)).data as T
}

/** Like api, but also gives any extra parts of the reply, such as the fresh club state an action sends back. */
export async function apiReply<T>(backend: Backend, method: 'GET' | 'POST', path: string, body?: unknown, token?: string): Promise<{ data: T; state?: unknown }> {
  const req = new Request(new URL(path, location.origin), {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  })
  let res: Response
  try { res = await send(backend, req) } catch {
    const e = new PHError('PH_NETWORK', navigator.onLine ? 'Could not reach the club server. Try again.' : 'You are offline. Changes need a connection.')
    // marks a reply that never arrived, so offline saving can keep the change on this device
    ;(e as PHError & { unreachable?: boolean }).unreachable = true
    throw e
  }
  let j: { ok: boolean; data?: T; state?: unknown; error?: { code: PHError['code']; message: string } }
  try { j = await res.json() } catch { throw new PHError('PH_NETWORK', 'The club server sent an unexpected reply.') }
  if (!j.ok) throw new PHError(j.error?.code ?? 'PH_NETWORK', j.error?.message ?? 'Something went wrong.')
  return { data: j.data as T, state: j.state }
}

export const requestId = () => crypto.randomUUID().replace(/-/g, '')

const blobs = new Map<string, Promise<string>>()
/** Where to load a player photo from. On the demo the photo lives on this device, so it becomes a local blob link. */
export function photoSrc(key: string): string | Promise<string> {
  const backend = loadAuth()?.backend ?? (JSON.parse(localStorage.getItem('picklehub.member.v1') ?? 'null') as { backend?: Backend } | null)?.backend ?? 'cloud'
  const path = `/api/photos/${key}`
  if (backend === 'cloud') return path
  let p = blobs.get(key)
  if (!p) { p = send('demo', new Request(new URL(path, location.origin))).then(r => r.blob()).then(b => URL.createObjectURL(b)); blobs.set(key, p) }
  return p
}
