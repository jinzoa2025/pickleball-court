import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PHError } from '@/domain/types'
import { api, apiReply, loadAuth, requestId, saveAuth, signOutEverything, type Auth, type Backend } from './api'
import type { ClubState, Results } from './model'
import { useToast } from '@/components/Toast'
import { setChatMark } from './chat'
import { OFFLINE_OPS, applyLocal, loadOutbox, loadSavedState, saveOutbox, saveState, withPending, type OutItem } from './outbox'

interface AuthCtx {
  auth: Auth | null
  signIn: (backend: Backend, code: string) => Promise<Auth>
  signOut: () => Promise<void>
  /** Uses a club sign-in that came from a player account (check-in or Enter club). */
  adopt: (a: Auth) => void
  call: <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T>
  /** Runs one club action and gets the fresh club state back in the same trip. */
  callOp: <T>(name: string, args: Record<string, unknown>, fresh?: boolean) => Promise<{ data: T; state?: ClubState }>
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
  const signOut = useCallback(async () => { qc.clear(); await signOutEverything() }, [qc])
  const adopt = useCallback((a: Auth) => { saveAuth(a); qc.removeQueries({ queryKey: ['state'] }); qc.removeQueries({ queryKey: ['results'] }); setAuth(a) }, [qc])
  const call = useCallback(async <T,>(method: 'GET' | 'POST', path: string, body?: unknown) => {
    if (!auth) throw new PHError('PH_AUTH', 'Sign in with your club access code.')
    try { return await api<T>(auth.backend, method, path, body, auth.token) } catch (e) {
      if (e instanceof PHError && e.code === 'PH_AUTH') { saveAuth(null); setAuth(null) }
      throw e
    }
  }, [auth])
  // ---- offline saving: changes wait on this device, in order, until the club server can be reached
  const flushing = useRef<Promise<void> | null>(null)
  const flush = useCallback(async () => {
    if (!auth || auth.backend !== 'cloud') return
    if (flushing.current) return flushing.current
    flushing.current = (async () => {
      const clubId = auth.club.id
      let sent = 0, failed = 0
      for (;;) {
        const items = loadOutbox(clubId)
        if (!items.length) break
        const it = items[0]
        try {
          await apiReply(auth.backend, 'POST', `/api/op/${it.name}`, it.args, auth.token)
          saveOutbox(clubId, loadOutbox(clubId).slice(1)); sent++
        } catch (e) {
          if (e instanceof PHError && (e as PHError & { unreachable?: boolean }).unreachable) break
          if (e instanceof PHError && e.code === 'PH_AUTH') break
          // the server said no (for example the game was changed on another device): drop it and the rest for that game
          const rest = loadOutbox(clubId).slice(1)
          const mid = it.args.match_id
          const keep = mid ? rest.filter(x => x.args.match_id !== mid) : rest
          failed += 1 + rest.length - keep.length
          saveOutbox(clubId, keep)
        }
      }
      if (sent || failed) await qc.invalidateQueries({ queryKey: ['state'] })
      if (failed) window.dispatchEvent(new CustomEvent('ph:outbox-failed', { detail: failed }))
    })().finally(() => { flushing.current = null })
    return flushing.current
  }, [auth, qc])
  useEffect(() => {
    if (!auth || auth.backend !== 'cloud') return
    const go = () => { if (navigator.onLine && loadOutbox(auth.club.id).length) void flush() }
    go()
    addEventListener('online', go)
    const t = setInterval(go, 15_000)
    return () => { removeEventListener('online', go); clearInterval(t) }
  }, [auth, flush])
  const keepOffline = useCallback((name: string, args: Record<string, unknown>) => {
    const clubId = auth!.club.id
    const qk = ['state', clubId]
    const cur = qc.getQueryData<ClubState>(qk)
    if (!cur) throw new PHError('PH_NETWORK', 'You are offline. Open the club once with a connection first.')
    const now = Date.now()
    const r = applyLocal(cur, name, args, now)
    if ('error' in r) throw new PHError('PH_CONFLICT', r.error)
    const items: OutItem[] = [...loadOutbox(clubId), { name, args, at: now }]
    saveOutbox(clubId, items)
    qc.setQueryData(qk, r.state); saveState(clubId, r.state)
    if (navigator.onLine) void flush()
    return { data: r.reply, state: r.state }
  }, [auth, qc, flush])

  const callOp = useCallback(async <T,>(name: string, args: Record<string, unknown>, fresh = true) => {
    if (!auth) throw new PHError('PH_AUTH', 'Sign in with your club access code.')
    if (auth.backend === 'cloud') {
      const waiting = loadOutbox(auth.club.id).length > 0
      if (OFFLINE_OPS.has(name)) {
        const full = { request_id: requestId(), ...args }
        // keep the order: while older changes wait, a new one waits behind them
        if (waiting || !navigator.onLine) return keepOffline(name, full) as { data: T; state?: ClubState }
        try { return await apiReply<T>(auth.backend, 'POST', `/api/op/${name}${fresh ? '?with=state' : ''}`, full, auth.token) as { data: T; state?: ClubState } } catch (e) {
          if (e instanceof PHError && (e as PHError & { unreachable?: boolean }).unreachable) return keepOffline(name, full) as { data: T; state?: ClubState }
          if (e instanceof PHError && e.code === 'PH_AUTH') { saveAuth(null); setAuth(null) }
          throw e
        }
      }
      if (waiting) {
        await flush()
        if (loadOutbox(auth.club.id).length) throw new PHError('PH_NETWORK', 'This needs a connection. Scores, finished games and check ins are saved on this phone and sent when you are back online.')
      }
    }
    try { return await apiReply<T>(auth.backend, 'POST', `/api/op/${name}${fresh ? '?with=state' : ''}`, { request_id: requestId(), ...args }, auth.token) as { data: T; state?: ClubState } } catch (e) {
      if (e instanceof PHError && e.code === 'PH_AUTH') { saveAuth(null); setAuth(null) }
      throw e
    }
  }, [auth])
  const v = useMemo(() => ({ auth, signIn, signOut, adopt, call, callOp }), [auth, signIn, signOut, adopt, call, callOp])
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
    queryFn: async () => {
      const s = await call<ClubState>('GET', '/api/state')
      if (auth?.backend !== 'cloud') return s
      saveState(auth.club.id, s)
      // changes still waiting on this device stay on screen until the server has them
      const pending = loadOutbox(auth.club.id)
      return pending.length ? withPending(s, pending) : s
    },
    // with no signal, the app opens with the last club state seen on this device
    initialData: () => (auth?.backend === 'cloud' ? loadSavedState(auth.club.id) : undefined),
    initialDataUpdatedAt: 0,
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
        const s = await call<{ seq: number; chat?: number }>('GET', '/api/sync')
        if (s.chat != null && setChatMark(s.chat)) { void qc.invalidateQueries({ queryKey: ['chat'], refetchType: 'active' }) }
        if (seqRef.current != null && s.seq !== seqRef.current) {
          await qc.invalidateQueries({ queryKey: ['state'] }); void qc.invalidateQueries({ queryKey: ['results'] }); void qc.invalidateQueries({ queryKey: ['tournaments'] })
        }
      } catch { /* shown by the offline banner */ }
    }
    const t = setInterval(tick, auth.backend === 'demo' ? 8_000 : 5_000)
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
  const { auth, callOp } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const m = useMutation({
    mutationFn: async ({ name, args, fresh = true }: { name: string; args: Record<string, unknown>; quiet?: boolean; success?: string; fresh?: boolean }) => {
      const r = await callOp<unknown>(name, args, fresh)
      // fresh false: the caller updates the screen itself (score taps), and the regular check keeps it in step
      if (!fresh) return r.data
      // show the change at once from the state that came back with the answer; fall back to a refetch
      if (r.state) {
        const key = ['state', auth?.club.id]
        const cur = qc.getQueryData<ClubState>(key)
        if (!cur || r.state.seq >= cur.seq) { await qc.cancelQueries({ queryKey: key }); qc.setQueryData(key, r.state) }
      } else await qc.invalidateQueries({ queryKey: ['state'] })
      return r.data
    },
    onSuccess: (_d, v) => {
      if (/finalize|cancel|adjust|register|archive|update|fresh|merge|swap|setServe|undoFinish|correctResult|confirmScore/i.test(v.name)) void qc.invalidateQueries({ queryKey: ['results'] })
      if (/AccessCode/.test(v.name)) void qc.invalidateQueries({ queryKey: ['codes'] })
      if (/ournament/.test(v.name)) void qc.invalidateQueries({ queryKey: ['tournaments'] })
      if (v.success) toast.show(v.success)
    },
    onError: (e, v) => {
      if (e instanceof PHError && e.code === 'PH_STALE') void qc.invalidateQueries({ queryKey: ['state'] })
      if (!v.quiet) toast.show(e instanceof Error ? e.message : 'Something went wrong.', 'error')
    },
  })
  const { mutateAsync } = m
  /** Resolves to the result, or undefined after an error (already shown as a toast). With raw, errors are thrown instead. */
  const run = useCallback(<T,>(name: string, args: Record<string, unknown>, opts: { quiet?: boolean; success?: string; raw?: boolean; fresh?: boolean } = {}) => {
    const p = mutateAsync({ name, args, quiet: opts.quiet || opts.raw, success: opts.success, fresh: opts.fresh }) as Promise<T>
    return (opts.raw ? p : p.catch(() => undefined)) as Promise<T | undefined>
  }, [mutateAsync])
  return { run, pending: m.isPending, pendingName: m.isPending ? m.variables?.name : undefined }
}

export const can = (role: string | undefined, min: 'scorer' | 'admin' | 'owner') =>
  ({ player: 0, scorer: 1, admin: 2, owner: 3 } as Record<string, number>)[role ?? 'player'] >= { scorer: 1, admin: 2, owner: 3 }[min]
