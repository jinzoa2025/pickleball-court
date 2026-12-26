import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CalendarClock, Check, QrCode, RotateCcw, UserPlus } from 'lucide-react'
import { PHError } from '@/domain/types'
import { useMember, type ClubAuthReply } from '@/lib/member'
import { useAuth } from '@/lib/session'
import { Avatar, Button, Spinner } from '@/components/ui'
import { CourtScene } from '@/components/Court3DLazy'
import { confetti } from '@/components/Confetti'
import { AccountForm } from './AccountForm'
import { AccountShell } from './Shell'

interface Done { session: string; state: string; ahead: number; auth: ClubAuthReply }
interface Match { id: string; display_name: string; rating: number; games: number; exact: boolean }
interface Pick { pick: Match[]; session: string }

/** Where the check-in QR code leads: sign in once, and you are in the queue. */
export function CheckinPage() {
  const { slug = '' } = useParams()
  const [params] = useSearchParams()
  const key = params.get('k') ?? ''
  const { member, call } = useMember()
  const { adopt } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [done, setDone] = useState<Done | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pick, setPick] = useState<Pick | null>(null)
  // the club's fixed code was scanned, but no game is on yet
  const [noGame, setNoGame] = useState<{ message: string; next: { title: string; scheduled_at: number } | null } | null>(null)
  const tried = useRef<string | null>(null)

  const go = useCallback(async (as?: { player_id: string } | { new: true }) => {
    setBusy(true); setErr(null)
    try {
      const r = await call<Done | Pick>('POST', `/api/clubs/${encodeURIComponent(slug)}/checkin`, { key, ...as })
      // the club already has a player with a name like this one: ask before making a new one
      if ('pick' in r) { setPick(r); return }
      setPick(null); setNoGame(null); setDone(r); void qc.invalidateQueries({ queryKey: ['me'] })
      setTimeout(() => confetti({ y: 0.3 }), 250)
      navigator.vibrate?.([30, 40, 30])
    } catch (x) {
      if (x instanceof PHError && x.code === 'PH_UNAVAILABLE') {
        const club = await call<{ upcoming?: { title: string; scheduled_at: number }[] }>('GET', `/api/clubs/${encodeURIComponent(slug)}`).catch(() => null)
        setNoGame({ message: x.message, next: club?.upcoming?.find(u => u.scheduled_at > Date.now() - 3_600_000) ?? null })
      } else setErr(x instanceof Error ? x.message : 'Could not check you in.')
    } finally { setBusy(false) }
  }, [call, key, qc, slug])

  // while no game is on, look again every 30 seconds, so the player does not have to scan again
  useEffect(() => {
    if (!noGame) return
    const t = setInterval(() => { if (document.visibilityState === 'visible') void go() }, 30_000)
    return () => clearInterval(t)
  }, [noGame, go])

  useEffect(() => {
    if (member && key && tried.current !== member.token) { tried.current = member.token; void go() }
  }, [member, key, go])

  const openClub = () => { if (done) { adopt({ ...done.auth, backend: member?.backend ?? 'cloud' }); nav('/play') } }

  if (!key) return <AccountShell><p className="card p-4 text-sm text-sub">This check-in link is missing its code. Scan the QR code at the courts again.</p></AccountShell>

  return (
    <AccountShell>
      <div className="relative -mx-4 -mt-5 mb-5 h-[34dvh] min-h-[220px] overflow-hidden">
        <CourtScene className="absolute inset-0" />
        <div className="absolute inset-0 bg-gradient-to-b from-bg/10 via-transparent to-bg" />
        {done && (
          <div className="absolute inset-0 flex items-center justify-center">
            <svg viewBox="0 0 64 64" className="size-24 drop-shadow-[0_0_24px_rgba(210,248,117,.6)]" aria-hidden>
              <circle cx="32" cy="32" r="29" fill="#0B1A06" stroke="#D2F875" strokeWidth="3" />
              <path d="M19 33 l9 9 l17 -19" fill="none" stroke="#D2F875" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" className="draw-check" />
            </svg>
          </div>
        )}
      </div>

      {done ? (
        <div className="text-center">
          <p className="eyebrow rise-in">{done.session}</p>
          <h1 className="display rise-in mt-1 text-[3rem] leading-none">{done.state === 'waiting' ? "You're in the queue" : done.state === 'resting' ? 'You are resting' : "You're checked in"}</h1>
          <p className="rise-in-2 mt-3 text-lg text-sub">
            {done.state !== 'waiting' ? 'You were already here.' : done.ahead === 0 ? 'You are first in line. Get your paddle ready.' : `${done.ahead} ${done.ahead === 1 ? 'player is' : 'players are'} ahead of you.`}
          </p>
          <Button size="lg" className="rise-in-3 glow-pulse mt-6 w-full" onClick={openClub}>See the queue and courts<ArrowRight size={18} /></Button>
        </div>
      ) : !member ? (
        <>
          <div className="mb-4 flex items-center gap-3"><QrCode size={28} className="text-lime" aria-hidden /><div><h1 className="display text-[2rem] leading-none">Check in to play</h1><p className="mt-1 text-sm text-sub">Sign in once, then you go straight into the queue.</p></div></div>
          <AccountForm />
        </>
      ) : pick && !err ? (
        <div className="rise-in">
          <p className="eyebrow">{pick.session}</p>
          <h1 className="display mt-1 text-[2.5rem] leading-none">Is this you?</h1>
          <p className="mt-2 text-lg text-sub">The club already has {pick.pick.length === 1 ? 'a player' : 'players'} with a name like yours. Pick your name so your games and rating stay together.</p>
          <ul className="mt-4 space-y-2">
            {pick.pick.map(p => (
              <li key={p.id} className="card flex items-center gap-3 p-3.5">
                <Avatar name={p.display_name} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-lg font-semibold">{p.display_name}</div>
                  <div className="text-sm text-mute">Rating {p.rating} · {p.games} {p.games === 1 ? 'game' : 'games'}</div>
                </div>
                <Button busy={busy} onClick={() => void go({ player_id: p.id })}><Check size={18} />That's me</Button>
              </li>
            ))}
          </ul>
          <Button variant="secondary" size="lg" className="mt-4 w-full" disabled={busy} onClick={() => void go({ new: true })}><UserPlus size={18} />No, I'm new here</Button>
        </div>
      ) : noGame ? (
        <div className="rise-in text-center">
          <CalendarClock size={40} className="mx-auto text-lime" aria-hidden />
          <h1 className="display mt-2 text-[2.5rem] leading-none">No game right now</h1>
          <p className="mt-3 text-lg text-sub">{noGame.message}</p>
          {noGame.next && <p className="card mt-4 p-3 text-lg">Next game: <span className="font-semibold">{noGame.next.title}</span>, {new Intl.DateTimeFormat(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(noGame.next.scheduled_at)}</p>}
          <p className="mt-4 text-sm text-mute">Keep this page open. It checks again by itself.</p>
          <Button size="lg" variant="secondary" className="mt-4 w-full" busy={busy} onClick={() => void go()}><RotateCcw size={18} />Check again</Button>
        </div>
      ) : busy ? <Spinner label="Checking you in" /> : err ? (
        <div className="card space-y-3 p-4 text-center">
          <p className="text-sm text-err" role="alert">{err}</p>
          <Button variant="secondary" onClick={() => { setPick(null); void go() }}><RotateCcw size={16} />Try again</Button>
        </div>
      ) : <Spinner label="Checking you in" />}
    </AccountShell>
  )
}
