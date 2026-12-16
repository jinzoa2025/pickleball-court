import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Clock, MapPin, Monitor, UserPlus } from 'lucide-react'
import { useMember, type ClubAuthReply, type MyGame } from '@/lib/member'
import { useAuth } from '@/lib/session'
import { Button, Empty, Field, Input, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { AccountForm } from './AccountForm'
import { Upcoming } from './MePage'
import { AccountShell } from './Shell'

interface ClubInfo {
  slug: string; name: string; area: string | null; about: string | null; join_policy: 'open' | 'request'; listed: boolean; board: boolean; live: boolean
  my_status: 'approved' | 'pending' | 'declined' | 'left' | null
  invited?: boolean
  upcoming: Omit<MyGame, 'slug' | 'club_id' | 'club_name'>[]
}

/** The three steps, in plain words, for someone who opened the club's link for the first time. */
function HowToJoin({ step }: { step: 1 | 2 | 3 }) {
  const steps = ['Make your account. Type your name and a password.', 'Tap the green "I\'m going" button on the game.', 'On the day, scan the QR code at the courts with your phone camera.']
  return (
    <section className="card p-4" aria-label="How to join">
      <h2 className="text-xl font-bold">How to join a game</h2>
      <ol className="mt-3 space-y-3">
        {steps.map((t, i) => (
          <li key={t} className="flex items-start gap-3">
            <span className={`flex size-9 shrink-0 items-center justify-center rounded-full text-lg font-bold ${i + 1 < step ? 'bg-lime text-on-lime' : i + 1 === step ? 'border-2 border-lime text-lime' : 'border-2 border-line text-mute'}`}>{i + 1}</span>
            <span className={`pt-1 text-lg leading-snug ${i + 1 === step ? 'font-semibold text-ink' : 'text-sub'}`}>{t}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function ClubPage() {
  const { slug = '' } = useParams()
  const [params] = useSearchParams()
  const invite = (params.get('i') ?? '').toLowerCase()
  const gameId = params.get('g')
  const { member, call } = useMember()
  const { adopt } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<'join' | 'open' | null>(null)
  const [joinAfterSignIn, setJoinAfterSignIn] = useState(false)
  const q = useQuery({
    queryKey: ['club', slug, member?.token, invite],
    queryFn: () => call<ClubInfo>('GET', `/api/clubs/${encodeURIComponent(slug)}${invite ? `?i=${encodeURIComponent(invite)}` : ''}`),
    retry: 1,
  })
  const c = q.data
  const join = async () => {
    if (!c) return
    setBusy('join')
    try {
      const r = await call<{ status: string }>('POST', `/api/clubs/${slug}/join`, { message: msg.trim() || undefined, invite: invite || undefined })
      await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: ['me'] })])
      toast.show(r.status === 'approved' ? `Welcome to ${c.name}.` : 'Request sent. The club will answer soon.')
    } catch (x) { toast.show(x instanceof Error ? x.message : 'Could not send the request.', 'error') } finally { setBusy(null) }
  }
  // someone who made their account from the club's invite link joins straight away, with no second button to find
  const joined = useRef(false)
  useEffect(() => {
    if (joinAfterSignIn && member && c && !q.isFetching && !joined.current) {
      joined.current = true; setJoinAfterSignIn(false)
      if (c.my_status !== 'approved') void join()
    }
  })
  // bring the shared game into view once it is on screen
  useEffect(() => {
    if (gameId && c?.my_status === 'approved') document.getElementById(`game-${gameId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [gameId, c?.my_status])

  if (q.isLoading) return <AccountShell><Spinner /></AccountShell>
  if (!c) return <AccountShell><Empty title="Club not found" body="Check the link, or search for the club." ><Link to="/find"><Button>Find clubs</Button></Link></Empty></AccountShell>
  const open = async () => {
    setBusy('open')
    try { adopt({ ...await call<ClubAuthReply>('POST', `/api/clubs/${slug}/enter`, {}), backend: member?.backend ?? 'cloud' }); nav('/play') }
    catch (x) { toast.show(x instanceof Error ? x.message : 'Could not open the club.', 'error') } finally { setBusy(null) }
  }
  const games: MyGame[] = c.upcoming.map(g => ({ ...g, slug: c.slug, club_id: '', club_name: c.name }))
  const isMember = c.my_status === 'approved'
  const easyJoin = !!c.invited || c.join_policy === 'open'
  const step: 1 | 2 | 3 = !member || !isMember ? 1 : games.some(g => g.i_am_going) ? 3 : 2
  return (
    <AccountShell>
      <section className="card rise-in overflow-hidden">
        <div className="relative h-24 bg-[linear-gradient(135deg,#1d5a8f_0%,#2a7a3f_60%,#0d1813_100%)]">
          <div className="absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_46%,rgba(255,255,255,.5)_46%_47%,transparent_47%_100%)] opacity-40" />
          {c.live && <span className="absolute right-3 top-3 flex items-center gap-1.5 rounded-[4px] bg-black/60 px-2 py-1 text-xs font-bold uppercase tracking-wider text-[#D2F875]"><span className="live-dot size-1.5 rounded-full bg-[#D2F875]" />Playing now</span>}
        </div>
        <div className="p-4">
          <h1 className="display text-[2.375rem] leading-none">{c.name}</h1>
          {c.area && <p className="mt-2 flex items-center gap-1.5 text-base text-sub"><MapPin size={17} aria-hidden />{c.area}</p>}
          {c.about && <p className="mt-3 whitespace-pre-line text-base text-sub">{c.about}</p>}
          {c.board && <div className="mt-4"><Link to={`/c/${c.slug}/board`}><Button variant="secondary" size="sm"><Monitor size={15} />Live board</Button></Link></div>}
        </div>
      </section>

      {(easyJoin || !member) && step < 3 && <div className="rise-in-2 mt-5"><HowToJoin step={step} /></div>}

      <section className="rise-in-2 mt-5">
        {!member ? <AccountForm intro={easyJoin ? `Make your account to join ${c.name}. If you already have one, tap "I have an account".` : `Sign in or make a player account to join ${c.name}.`} onDone={() => { if (easyJoin) setJoinAfterSignIn(true) }} />
          : isMember ? (
            <div className="card flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-40 flex-1"><p className="text-lg font-semibold">You are a member</p><p className="text-base text-sub">See the courts and the line of players waiting.</p></div>
              <Button variant="secondary" busy={busy === 'open'} onClick={open}>Open club<ArrowRight size={17} /></Button>
            </div>
          ) : c.my_status === 'pending' && !easyJoin ? (
            <div className="card flex items-start gap-3 p-4"><Clock size={22} className="mt-0.5 shrink-0 text-lime" aria-hidden /><p className="text-base text-sub">You asked to join. The club will answer soon. You can also scan the check-in code at the courts to join on the day.</p></div>
          ) : (
            <div className="card space-y-3 p-4">
              <p className="text-base text-sub">{easyJoin ? 'Tap the button to join. Then you can say you are going to a game.' : 'The club organizer says yes to new players.'} The club sees your name, photo, area, gender and level.</p>
              {!easyJoin && <Field label="Message to the club" hint="Optional."><Input value={msg} onChange={e => setMsg(e.target.value)} maxLength={300} placeholder="Hi! I play on weekends." /></Field>}
              <Button size="lg" className="w-full text-lg" busy={busy === 'join'} onClick={join}><UserPlus size={20} />{easyJoin ? `Join ${c.name}` : 'Ask to join'}</Button>
            </div>
          )}
      </section>

      {(c.listed || c.invited || isMember) && (isMember ? <Upcoming games={games} compact highlight={gameId} /> : games.length > 0 && (
        <section className="mt-5">
          <h2 className="display mb-2 text-2xl">Upcoming games</h2>
          <ul className="space-y-2">{games.map(g => (
            <li key={g.id} className={`card p-4 ${gameId === g.id ? 'ring-2 ring-lime' : ''}`}>
              <div className="text-lg font-semibold">{g.title}</div>
              <div className="text-base text-sub">{new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(g.scheduled_at)}{g.location ? ` · ${g.location}` : ''}</div>
              <div className="text-sm text-mute">{g.going_count} going</div>
            </li>
          ))}</ul>
          <p className="mt-2 text-base text-mute">Join the club first. Then you can tap "I'm going".</p>
        </section>
      ))}
    </AccountShell>
  )
}
