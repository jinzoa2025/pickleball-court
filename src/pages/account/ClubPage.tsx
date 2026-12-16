import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, Clock, MapPin, Monitor, Search, UserPlus } from 'lucide-react'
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
  my_claim?: string | null
  invited?: boolean
  upcoming: Omit<MyGame, 'slug' | 'club_id' | 'club_name'>[]
}

/** The three steps, in plain words, for someone who opened the club's link for the first time. */
function HowToJoin({ step, needsYes }: { step: 1 | 2 | 3 | 4; needsYes: boolean }) {
  const steps = [
    'Make your account. Type your name and a password.',
    ...(needsYes ? ['Wait for the club to say yes. This is so the club knows who is coming.'] : []),
    'Tap the green "I\'m going" button on the game.',
    'On the day, scan the QR code at the courts with your phone camera.',
  ]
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

/** "Which one is you?" The club's own list of players who have no account yet, plus "I'm new". */
function WhoAreYou({ names, pick, setPick }: { names: { id: string; display_name: string }[]; pick: string | null | undefined; setPick: (v: string | null) => void }) {
  const [q, setQ] = useState('')
  const shown = names.filter(n => n.display_name.toLowerCase().includes(q.trim().toLowerCase()))
  const row = (key: string, label: string, value: string | null, sub?: string) => {
    const on = pick === value
    return (
      <li key={key}>
        <button type="button" aria-pressed={on} onClick={() => setPick(value)}
          className={`flex w-full items-center gap-3 rounded-[var(--radius-btn)] border-2 px-3 py-3 text-left text-lg transition-colors ${on ? 'border-lime bg-lime/10 font-semibold text-ink' : 'border-line bg-surf text-ink hover:bg-elev'}`}>
          <span className={`flex size-7 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-lime bg-lime text-on-lime' : 'border-line'}`}>{on && <Check size={16} aria-hidden />}</span>
          <span className="min-w-0 flex-1"><span className="block truncate">{label}</span>{sub && <span className="block text-sm font-normal text-sub">{sub}</span>}</span>
        </button>
      </li>
    )
  }
  return (
    <fieldset className="space-y-2">
      <legend className="text-lg font-semibold">Which one is you?</legend>
      <p className="text-base text-sub">The club may have added you already. Pick your name to keep your games and rating.</p>
      {names.length > 8 && (
        <label className="flex items-center gap-2 rounded-[var(--radius-btn)] border border-line bg-surf px-3">
          <Search size={18} className="text-mute" aria-hidden />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Type your name" aria-label="Find your name" className="h-12 w-full bg-transparent text-lg outline-none" />
        </label>
      )}
      <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
        {shown.map(n => row(n.id, n.display_name, n.id))}
        {!shown.length && <li className="px-1 py-2 text-base text-mute">No name like that. Tap "I'm new" below.</li>}
      </ul>
      <ul>{row('new', "I'm new here", null, 'My name is not on the list')}</ul>
    </fieldset>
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
  // undefined: not picked yet; null: "I'm new"; a player id: "this is me"
  const [pick, setPick] = useState<string | null | undefined>(undefined)
  const q = useQuery({
    queryKey: ['club', slug, member?.token, invite],
    queryFn: () => call<ClubInfo>('GET', `/api/clubs/${encodeURIComponent(slug)}${invite ? `?i=${encodeURIComponent(invite)}` : ''}`),
    retry: 1,
  })
  const c = q.data
  const canAsk = !!member && !!c && c.my_status !== 'approved' && c.my_status !== 'pending'
  const namesQ = useQuery({
    queryKey: ['club-names', slug, member?.token, invite],
    queryFn: () => call<{ id: string; display_name: string }[]>('GET', `/api/clubs/${encodeURIComponent(slug)}/names${invite ? `?i=${encodeURIComponent(invite)}` : ''}`),
    enabled: canAsk, retry: 0,
  })
  const names = namesQ.data ?? []
  const join = async () => {
    if (!c) return
    setBusy('join')
    try {
      const r = await call<{ status: string }>('POST', `/api/clubs/${slug}/join`, { message: msg.trim() || undefined, invite: invite || undefined, ...(pick !== undefined ? { player_id: pick } : {}) })
      await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: ['me'] })])
      toast.show(r.status === 'approved' ? `Welcome to ${c.name}.` : 'Request sent. The club will answer soon.')
    } catch (x) { toast.show(x instanceof Error ? x.message : 'Could not send the request.', 'error') } finally { setBusy(null) }
  }
  // someone who made their account from the club's invite link sends the join request straight away, with no second button to find
  const joined = useRef(false)
  useEffect(() => {
    // when the club has names to pick from, the person picks first and taps the button themselves
    if (joinAfterSignIn && member && c && !q.isFetching && !namesQ.isFetching && !joined.current) {
      joined.current = true; setJoinAfterSignIn(false)
      if (c.my_status !== 'approved' && c.my_status !== 'pending' && !names.length) void join()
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
  // an open club lets people in at once; every other club says yes to each new player first
  const easyJoin = c.join_policy === 'open'
  const autoAsk = easyJoin || !!c.invited
  const needsYes = !easyJoin
  const asked = c.my_status === 'pending'
  const going = games.some(g => g.i_am_going)
  const step = (!member ? 1 : !isMember ? (needsYes && asked ? 2 : 1) : going ? (needsYes ? 4 : 3) : (needsYes ? 3 : 2)) as 1 | 2 | 3 | 4
  const lastStep = needsYes ? 4 : 3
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

      {(autoAsk || !member || asked) && step < lastStep && <div className="rise-in-2 mt-5"><HowToJoin step={step} needsYes={needsYes} /></div>}

      <section className="rise-in-2 mt-5">
        {!member ? <AccountForm intro={autoAsk ? `Make your account to join ${c.name}. If you already have one, tap "I have an account".` : `Sign in or make a player account to join ${c.name}.`} onDone={() => { if (autoAsk) setJoinAfterSignIn(true) }} />
          : isMember ? (
            <div className="card flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-40 flex-1"><p className="text-lg font-semibold">You are a member</p><p className="text-base text-sub">See the courts and the line of players waiting.</p></div>
              <Button variant="secondary" busy={busy === 'open'} onClick={open}>Open club<ArrowRight size={17} /></Button>
            </div>
          ) : asked ? (
            <div className="card flex items-start gap-3 p-4"><Clock size={22} className="mt-0.5 shrink-0 text-lime" aria-hidden /><div className="text-base text-sub"><p className="text-lg font-semibold text-ink">{c.my_claim ? `You asked to join as ${c.my_claim}` : 'You asked to join'}</p><p>The club will check and say yes. Then you can tap "I'm going" on a game. Open this page again to see.</p><p className="mt-1">At the courts, you can also scan the check-in QR code. That lets you in right away.</p></div></div>
          ) : (
            <div className="card space-y-3 p-4">
              {names.length > 0 && <WhoAreYou names={names} pick={pick} setPick={setPick} />}
              <p className="text-base text-sub">{easyJoin && !pick ? 'Tap the button to join. Then you can say you are going to a game.' : 'The club says yes to each new player.'} The club sees your name, photo, area, gender and level.</p>
              {(!easyJoin || !!pick) && <Field label="Message to the club" hint="Optional."><Input value={msg} onChange={e => setMsg(e.target.value)} maxLength={300} placeholder="Hi! I play on weekends." /></Field>}
              <Button size="lg" className="w-full text-lg" busy={busy === 'join'} disabled={names.length > 0 && pick === undefined} onClick={join}><UserPlus size={20} />{pick ? `Ask to join as ${names.find(n => n.id === pick)?.display_name ?? 'this player'}` : easyJoin ? `Join ${c.name}` : 'Ask to join'}</Button>
              {names.length > 0 && pick === undefined && <p className="text-center text-base text-mute">Pick your name above, or tap "I'm new here".</p>}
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
          <p className="mt-2 text-base text-mute">{asked ? 'When the club says yes, you can tap "I\'m going".' : 'Join the club first. Then you can tap "I\'m going".'}</p>
        </section>
      ))}
    </AccountShell>
  )
}
