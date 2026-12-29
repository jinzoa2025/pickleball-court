import type { StarRank } from '@/domain/stars'
import type { Streak } from '@/domain/streak'
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PHError } from '@/domain/types'
import { api, loadAuth, signOutEverything, type Auth, type Backend } from './api'
import type { Level, MemberGender } from './model'

/** A player's own account. It works across clubs, unlike a club access code. */
export interface MemberAuth { backend: Backend; token: string; expires_at: number }
export interface Profile { id: string; username: string; display_name: string; area: string | null; gender: MemberGender; level: Level; photo_key: string | null }
export interface MyClub { role?: string | null; club_id: string; slug: string; name: string; area: string | null; status: 'approved' | 'pending'; player_id: string | null; live_title: string | null; queue_state: string | null; rating?: number | null; streak?: Streak | null; board?: boolean; place?: number | null; field?: number | null; ranked_games?: number; min_games?: number; star?: StarRank | null; invited_at?: number | null; invite_name?: string | null }
export interface MyGame { id: string; club_id: string; slug: string; club_name: string; title: string; scheduled_at: number; planned_end: number | null; location: string | null; capacity: number | null; going_count: number; i_am_going: boolean; event_key?: string; fee?: number }
export interface MySignup { status: 'pending' | 'confirmed'; guests: number; paid: number; event_key: string; fee: number; title: string; scheduled_at: number; location: string | null; club_name: string }
export interface Me { member: Profile; site_admin?: boolean; clubs: MyClub[]; upcoming: MyGame[]; signups?: MySignup[] }

const KEY = 'picklehub.member.v1'
function load(): MemberAuth | null {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) ?? 'null') as MemberAuth | null
    return a && typeof a.token === 'string' && a.expires_at > Date.now() ? a : null
  } catch { return null }
}
const save = (a: MemberAuth | null) => (a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY))

/** Player accounts use the same place as the club sign-in: the demo on this device, or the club server. */
export const accountBackend = (): Backend => load()?.backend ?? loadAuth()?.backend ?? 'cloud'

interface Ctx {
  member: MemberAuth | null
  signUp: (a: { username: string; password: string; display_name: string; website?: string }) => Promise<void>
  signIn: (username: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  call: <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T>
}
const C = createContext<Ctx | null>(null)

export function MemberProvider({ children }: { children: ReactNode }) {
  const [member, setMember] = useState<MemberAuth | null>(load)
  const qc = useQueryClient()
  const keep = useCallback((backend: Backend, r: { token: string; expires_at: number }) => {
    const a = { backend, token: r.token, expires_at: r.expires_at }
    save(a); setMember(a); void qc.invalidateQueries({ queryKey: ['me'] })
  }, [qc])
  const signUp = useCallback(async (a: { username: string; password: string; display_name: string; website?: string }) => {
    const b = accountBackend()
    keep(b, await api<{ token: string; expires_at: number }>(b, 'POST', '/api/me/signup', a))
  }, [keep])
  const signIn = useCallback(async (username: string, password: string) => {
    const b = accountBackend()
    keep(b, await api<{ token: string; expires_at: number }>(b, 'POST', '/api/me/signin', { username, password }))
  }, [keep])
  const signOut = useCallback(async () => { qc.clear(); await signOutEverything() }, [qc])
  const call = useCallback(async <T,>(method: 'GET' | 'POST', path: string, body?: unknown) => {
    const a = member
    try { return await api<T>(a?.backend ?? accountBackend(), method, path, body, a?.token) } catch (e) {
      if (a && e instanceof PHError && e.code === 'PH_AUTH' && path.startsWith('/api/me')) { save(null); setMember(null) }
      throw e
    }
  }, [member])
  const v = useMemo(() => ({ member, signUp, signIn, signOut, call }), [member, signUp, signIn, signOut, call])
  return <C.Provider value={v}>{children}</C.Provider>
}

export function useMember() {
  const c = useContext(C)
  if (!c) throw new Error('useMember outside MemberProvider')
  return c
}

export function useMe() {
  const { member, call } = useMember()
  return useQuery({ queryKey: ['me', member?.token], queryFn: () => call<Me>('GET', '/api/me'), enabled: !!member, staleTime: 10_000 })
}

/** The club sign-in that comes back from check-in and Enter club. */
export type ClubAuthReply = Omit<Auth, 'backend'>
