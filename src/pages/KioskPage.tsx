import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type { ClubState } from '@/lib/model'
import { Check, LogOut, Search, X } from 'lucide-react'
import { PHError } from '@/domain/types'
import { priorityOrder } from '@/domain/matchmaking'
import { can, useAuth, useClub, useOp } from '@/lib/session'
import { Avatar, Button, Input, Logo, Spinner } from '@/components/ui'

/**
 * Kiosk check in: a tablet or phone at the courts, signed in as a scorer, shows everyone in the club.
 * Players tap their own name and are in the line. The screen resets itself after each check in.
 */
export function KioskPage() {
  const { auth } = useAuth()
  const club = useClub()
  const { run } = useOp()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<string | null>(null)
  const [done, setDone] = useState<{ name: string; place: number | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exit, setExit] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  // keep the screen on while the kiosk is open, where the device allows it
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    const get = () => (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen').then(l => { lock = l }).catch(() => {})
    void get()
    const vis = () => { if (!document.hidden) void get() }
    document.addEventListener('visibilitychange', vis)
    return () => { document.removeEventListener('visibilitychange', vis); void lock?.release().catch(() => {}) }
  }, [])
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const s = club.data
  const here = useMemo(() => new Set((s?.live?.queue ?? []).filter(x => x.state !== 'left').map(x => x.player_id)), [s])
  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return (s?.players ?? []).filter(p => !p.archived_at && !here.has(p.id) && words.every(w => p.display_name.toLowerCase().split(/\s+/).some(n => n.startsWith(w))))
      .sort((a, b) => a.display_name.localeCompare(b.display_name))
  }, [s, here, q])
  if (club.isLoading) return <Spinner />
  if (!s) return null
  if (!can(auth?.role, 'scorer')) return <Message title="Kiosk needs a scorer sign in" body="Sign this device in with a scorer or admin code, then open the kiosk again." onBack={() => nav('/play')} />
  const live = s.live
  const person = pick ? s.players.find(p => p.id === pick) : null
  const reset = () => { setPick(null); setQ(''); setError(null) }
  const checkIn = async () => {
    if (!person || !live || busy) return
    setBusy(true); setError(null)
    try {
      await run('checkIn', { session_id: live.session.id, player_id: person.id }, { raw: true })
      // place in line, from the fresh state
      const fresh = qc.getQueryData<ClubState>(['state', auth?.club.id])?.live
      const waiting = (fresh?.queue ?? []).filter(x => x.state === 'waiting').map(x => ({ id: x.player_id, name: '', gender: 'unspecified' as const, rating: 0,
        eligible_since: x.eligible_since, games_played: x.games_played, queue_order: x.queue_order, bypass_count: x.bypass_count }))
      const i = priorityOrder(waiting, Number(fresh?.session.config.max_bypasses ?? s.settings.max_bypasses)).findIndex(x => x.id === person.id)
      setDone({ name: person.display_name.split(' ')[0], place: i >= 0 ? i + 1 : null })
      reset()
      timer.current = window.setTimeout(() => setDone(null), 4000)
    } catch (e) {
      setError(e instanceof PHError ? e.message : 'That did not work. Try again.')
    } finally { setBusy(false) }
  }

  return (
    <div className="kiosk min-h-dvh bg-bg px-4 pb-10 pt-[max(16px,env(safe-area-inset-top))] text-ink sm:px-8">
      <header className="mx-auto flex max-w-5xl items-center gap-3">
        <Logo size={44} />
        <div className="min-w-0 flex-1">
          <div className="eyebrow">{s.club.name}</div>
          <h1 className="display truncate text-[1.75rem] leading-tight sm:text-[2.25rem]">{live ? 'Tap your name to check in' : 'No game right now'}</h1>
        </div>
        <button type="button" onClick={() => setExit(true)} className="flex min-h-11 items-center gap-1.5 rounded-[var(--radius-btn)] px-3 text-sm text-mute" aria-label="Leave kiosk"><LogOut size={16} />Exit</button>
      </header>

      {!live ? (
        <p className="mx-auto mt-10 max-w-xl text-center text-lg text-sub">Check in opens when the organizer starts today’s game. This screen updates by itself.</p>
      ) : (
        <main className="mx-auto mt-5 max-w-5xl">
          <label className="relative block">
            <span className="sr-only">Find your name</span>
            <Search size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Type your name" className="h-16 pl-12 text-xl" autoComplete="off" />
          </label>
          <p className="mt-2 text-sm text-sub">{here.size} checked in for {live.session.title}.</p>
          {list.length ? (
            <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {list.map(p => (
                <li key={p.id}>
                  <button type="button" onClick={() => { setPick(p.id); setError(null) }}
                    className="card flex min-h-24 w-full flex-col items-center justify-center gap-2 px-2 py-3 text-center transition-transform active:scale-[.97]">
                    <Avatar name={p.display_name} photo={p.photo_key} size={48} zoom={false} />
                    <span className="line-clamp-2 break-words text-[1.0625rem] font-semibold leading-tight">{p.display_name}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="mt-8 text-center text-lg text-sub">{q ? 'No name matches. Ask the organizer to add you.' : 'Everyone is checked in.'}</p>}
        </main>
      )}

      {person && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal aria-label="Check in">
          <div className="card w-full max-w-md p-6 text-center">
            <Avatar name={person.display_name} photo={person.photo_key} size={88} zoom={false} />
            <p className="mt-3 text-sub">Is this you?</p>
            <p className="display mt-1 text-[1.75rem] leading-tight">{person.display_name}</p>
            {error && <p className="mt-3 text-sm text-err">{error}</p>}
            <div className="mt-6 grid grid-cols-2 gap-3">
              <Button variant="secondary" size="lg" onClick={reset}><X size={18} />Not me</Button>
              <Button size="lg" busy={busy} onClick={checkIn}><Check size={18} />Check me in</Button>
            </div>
          </div>
        </div>
      )}

      {done && (
        <button type="button" onClick={() => setDone(null)} className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-bg/95 p-6 text-center" aria-live="polite">
          <span className="flex size-24 items-center justify-center rounded-full bg-lime text-on-lime"><Check size={52} strokeWidth={3} /></span>
          <span className="display mt-5 text-[2.25rem] leading-tight">You’re in, {done.name}!</span>
          {done.place && <span className="mt-2 text-xl text-sub">Number {done.place} in line. Watch the courts for your name.</span>}
        </button>
      )}

      {exit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal aria-label="Leave kiosk">
          <div className="card w-full max-w-sm p-5">
            <p className="font-semibold">Leave the kiosk?</p>
            <p className="mt-1 text-sm text-sub">For organizers. Players check in from the name list.</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Button variant="secondary" onClick={() => setExit(false)}>Stay</Button>
              <Button onClick={() => nav('/play')}>Leave</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Message({ title, body, onBack }: { title: string; body: string; onBack: () => void }) {
  return (
    <div className="mx-auto mt-16 max-w-md px-4 text-center">
      <h1 className="display text-2xl">{title}</h1>
      <p className="mt-2 text-sub">{body}</p>
      <Button className="mt-5" onClick={onBack}>Back</Button>
    </div>
  )
}
