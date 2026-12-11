import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, QrCode, RotateCcw } from 'lucide-react'
import { useMember, type ClubAuthReply } from '@/lib/member'
import { useAuth } from '@/lib/session'
import { Button, Spinner } from '@/components/ui'
import { CourtScene } from '@/components/Court3DLazy'
import { confetti } from '@/components/Confetti'
import { AccountForm } from './AccountForm'
import { AccountShell } from './Shell'

interface Done { session: string; state: string; ahead: number; auth: ClubAuthReply }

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
  const tried = useRef<string | null>(null)

  const go = useCallback(async () => {
    setBusy(true); setErr(null)
    try {
      const r = await call<Done>('POST', `/api/clubs/${encodeURIComponent(slug)}/checkin`, { key })
      setDone(r); void qc.invalidateQueries({ queryKey: ['me'] })
      setTimeout(() => confetti({ y: 0.3 }), 250)
      navigator.vibrate?.([30, 40, 30])
    } catch (x) { setErr(x instanceof Error ? x.message : 'Could not check you in.') } finally { setBusy(false) }
  }, [call, key, qc, slug])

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
          <h1 className="display rise-in mt-1 text-[48px] leading-none">{done.state === 'waiting' ? "You're in the queue" : done.state === 'resting' ? 'You are resting' : "You're checked in"}</h1>
          <p className="rise-in-2 mt-3 text-lg text-sub">
            {done.state !== 'waiting' ? 'You were already here.' : done.ahead === 0 ? 'You are first in line. Get your paddle ready.' : `${done.ahead} ${done.ahead === 1 ? 'player is' : 'players are'} ahead of you.`}
          </p>
          <Button size="lg" className="rise-in-3 glow-pulse mt-6 w-full" onClick={openClub}>See the queue and courts<ArrowRight size={18} /></Button>
        </div>
      ) : !member ? (
        <>
          <div className="mb-4 flex items-center gap-3"><QrCode size={28} className="text-lime" aria-hidden /><div><h1 className="display text-[32px] leading-none">Check in to play</h1><p className="mt-1 text-sm text-sub">Sign in once, then you go straight into the queue.</p></div></div>
          <AccountForm />
        </>
      ) : busy ? <Spinner label="Checking you in" /> : err ? (
        <div className="card space-y-3 p-4 text-center">
          <p className="text-sm text-err" role="alert">{err}</p>
          <Button variant="secondary" onClick={() => void go()}><RotateCcw size={16} />Try again</Button>
        </div>
      ) : <Spinner label="Checking you in" />}
    </AccountShell>
  )
}
