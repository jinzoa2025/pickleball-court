import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PHError } from '@/domain/types'
import { api, loadAuth, requestId, saveAuth, type Auth, type Backend } from './api'
import type { ClubState, Results } from './model'
import { useToast } from '@/components/Toast'

interface AuthCtx {
  auth: Auth | null
  signIn: (backend: Backend, code: string) => Promise<Auth>
  signOut: () => Promise<void>
  /** Uses a club sign-in that came from a player account (check-in or Enter club). */
  adopt: (a: Auth) => void
  call: <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T>
}
const Ctx = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<Auth | null>(() => loadAuth())
  const qc = useQueryClient()
  const signIn = useCallback(async (backend: Backend, code: string) => {
    const r = await api<Omit<Auth, 'backend'>>(backend, 'POST', '/api/auth/redeem', { code })
    const a: Auth = { ...r, backend }
    saveAuth(a); qc.clear(); setAuth(a)
    return a
  }, [qc])
  const signOut = useCallback(async () => {
    const a = auth
    saveAuth(null); setAuth(null); qc.clear()
    if (a) await api(a.backend, 'POST', '/api/auth/signout', {}, a.token).catch(() => {})
  }, [auth, qc])
  const adopt = useCallback((a: Auth) => { saveAuth(a); qc.removeQueries({ queryKey: ['state'] }); qc.removeQueries({ queryKey: ['results'] }); setAuth(a) }, [qc])
  const call = useCallback(async <T,>(method: 'GET' | 'POST', path: string, body?: unknown) => {
    if (!auth) throw new PHError('PH_AUTH', 'Sign in with your club access code.')
    try { return await api<T>(auth.backend, method, path, body, auth.token) } catch (e) {
      if (e instanceof PHError && e.code === 'PH_AUTH') { saveAuth(null); setAuth(null) }
      throw e
    }
  }, [auth])
  const v = useMemo(() => ({ auth, signIn, signOut, adopt, call }), [auth, signIn, signOut, adopt, call])
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>
}
export function useAuth() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}

/** The club, roster and live session. Polls a tiny /api/sync and refetches only when something changed. */
export function useClub() {
  const { auth, call } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['state', auth?.club.id],
    queryFn: () => call<ClubState>('GET', '/api/state'),
    enabled: !!auth, staleTime: 2_000, refetchOnWindowFocus: true,
  })
  const seq = q.data?.seq
  const seqRef = useRef(seq); seqRef.current = seq
  useEffect(() => {
    if (!auth) return
    let stop = false
    const tick = async () => {
      if (stop || document.hidden || !navigator.onLine) return
      try {
        const s = await call<{ seq: number }>('GET', '/api/sync')
        if (seqRef.current != null && s.seq !== seqRef.current) {
          await qc.invalidateQueries({ queryKey: ['state'] }); void qc.invalidateQueries({ queryKey: ['results'] })
        }
      } catch { /* shown by the offline banner */ }
    }
    const t = setInterval(tick, auth.backend === 'demo' ? 8_000 : 4_000)
    return () => { stop = true; clearInterval(t) }
  }, [auth, call, qc])
  return q
}

export function useResults() {
  const { auth, call } = useAuth()
  return useQuery({ queryKey: ['results', auth?.club.id], queryFn: () => call<Results>('GET', '/api/results'), enabled: !!auth, staleTime: 15_000 })
}

/** Runs one club action. Each tap gets its own request id, so a retried tap never does the action twice. */
export function useOp() {
  const { call } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const m = useMutation({
    mutationFn: ({ name, args }: { name: string; args: Record<string, unknown>; quiet?: boolean; success?: string }) =>
      call<unknown>('POST', `/api/op/${name}`, { request_id: requestId(), ...args }),
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ['state'] })
      if (/finalize|cancel|adjust|register|archive|update/i.test(v.name)) void qc.invalidateQueries({ queryKey: ['results'] })
      if (/AccessCode/.test(v.name)) void qc.invalidateQueries({ queryKey: ['codes'] })
      if (v.success) toast.show(v.success)
    },
    onError: (e, v) => {
      if (e instanceof PHError && e.code === 'PH_STALE') void qc.invalidateQueries({ queryKey: ['state'] })
      if (!v.quiet) toast.show(e instanceof Error ? e.message : 'Something went wrong.', 'error')
    },
  })
  const { mutateAsync } = m
  /** Resolves to the result, or undefined after an error (already shown as a toast). With raw, errors are thrown instead. */
  const run = useCallback(<T,>(name: string, args: Record<string, unknown>, opts: { quiet?: boolean; success?: string; raw?: boolean } = {}) => {
    const p = mutateAsync({ name, args, quiet: opts.quiet || opts.raw, success: opts.success }) as Promise<T>
    return (opts.raw ? p : p.catch(() => undefined)) as Promise<T | undefined>
  }, [mutateAsync])
  return { run, pending: m.isPending, pendingName: m.isPending ? m.variables?.name : undefined }
}

export const can = (role: string | undefined, min: 'scorer' | 'admin' | 'owner') =>
  ({ player: 0, scorer: 1, admin: 2, owner: 3 } as Record<string, number>)[role ?? 'player'] >= { scorer: 1, admin: 2, owner: 3 }[min]
