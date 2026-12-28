import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Check, ChevronDown, Clock, Hourglass, MapPin, Megaphone, Minus, Plus, Share2, Tag, Users } from 'lucide-react'
import { useMember } from '@/lib/member'
import { Avatar, Button, Empty, Field, Input, Logo, Sheet, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { AccountForm } from './AccountForm'
import { AccountShell } from './Shell'
import { peso } from '@/lib/format'

interface Person { name: string; photo_key: string | null; guests: number; me: boolean }
export interface EventView {
  key: string; title: string; scheduled_at: number; planned_end: number | null; location: string | null; map_url: string | null; fee: number; details: string | null
  capacity: number | null; guests_max: number; state: 'draft' | 'active' | 'closed'; club: { name: string; slug: string; area: string | null }
  confirmed: Person[]; confirmed_seats: number; waitlist: Person[]; waitlist_seats: number
  mine: null | { status: 'pending' | 'confirmed'; guests: number; guest_names: string[]; note: string | null }; in_club: boolean
}

const dayLong = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).format(ms)
const time = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms)
const hours = (a: number, b: number | null) => {
  if (!b) return null
  const h = Math.round(((b - a) / 3_600_000) * 2) / 2
  return `${h} ${h === 1 ? 'hour' : 'hours'}`
}
export const mapLink = (e: { map_url: string | null; location: string | null }) =>
  e.map_url ?? (e.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.location)}` : null)

/** A scheduled game's sign-up page. Anyone with the link sees it; a player account puts their name down. */
export function EventPage() {
  const { key = '' } = useParams()
  const { member, call } = useMember()
  const qc = useQueryClient()
  const toast = useToast()
  const [joining, setJoining] = useState(false)
  const [busy, setBusy] = useState(false)
  const q = useQuery({ queryKey: ['event', key, member?.token], queryFn: () => call<EventView>('GET', `/api/e/${encodeURIComponent(key)}`), refetchInterval: 20_000, retry: 1 })
  useEffect(() => { if (q.data) document.title = `${q.data.title} · ${q.data.club.name}` }, [q.data])
  if (q.isLoading) return <AccountShell><Spinner /></AccountShell>
  if (!q.data) return <AccountShell><Empty title="Game not found" body={q.error instanceof Error ? q.error.message : 'This link does not work.'} /></AccountShell>
  const e = q.data
  const left = e.capacity ? Math.max(0, e.capacity - e.confirmed_seats) : null
  const open = e.state === 'draft'
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['event', key] }), qc.invalidateQueries({ queryKey: ['me'] })])
  const cancel = async () => {
    if (!confirm(e.mine?.status === 'confirmed' ? 'Take your name off? Your confirmed spot goes to the next person. Check the organizer\'s note about refunds.' : 'Take your name off the waitlist?')) return
    setBusy(true)
    try { await call('POST', `/api/e/${key}/cancel`, {}); await refresh(); toast.show('Your name is off the list.') }
    catch (x) { toast.show(x instanceof Error ? x.message : 'Could not save.', 'error') } finally { setBusy(false) }
  }
  const share = async () => {
    const url = location.href.split('?')[0]
    const text = `${e.title} · ${dayLong(e.scheduled_at)} at ${time(e.scheduled_at)}${e.location ? ` · ${e.location}` : ''}. ${peso(e.fee)} per player.`
    if (navigator.share) { try { await navigator.share({ title: e.title, text, url }); return } catch (x) { if ((x as Error).name === 'AbortError') return } }
    await navigator.clipboard.writeText(`${text}\n${url}`); toast.show('Link copied.')
  }
  const map = mapLink(e)
  const dur = hours(e.scheduled_at, e.planned_end)
  const slots = e.capacity ? Math.max(0, e.capacity - e.confirmed.length - e.confirmed.reduce((n, p) => n + p.guests, 0)) : 0

  return (
    <AccountShell back={{ to: `/c/${e.club.slug}`, label: e.club.name }} noNav>
      <div className="pb-6">
        <header className="event-hero card relative overflow-hidden p-5">
          <div aria-hidden className="pointer-events-none absolute -right-10 -top-12 size-48 rounded-full bg-lime/10 blur-2xl" />
          <div className="flex items-center gap-2">
            <span className="eyebrow">{e.club.name}</span>
            <StatePill e={e} left={left} />
          </div>
          <h1 className="display mt-1.5 text-[2rem] leading-[1.05]">{e.title}</h1>
          <ul className="mt-4 space-y-3">
            <Row icon={<CalendarDays size={19} />} main={`${dayLong(e.scheduled_at)} · ${time(e.scheduled_at)}`} sub={dur ? `${dur}, until ${time(e.planned_end!)}` : undefined} />
            {e.location && <Row icon={<MapPin size={19} />} main={e.location} sub={e.club.area ?? undefined}
              extra={map ? <a href={map} target="_blank" rel="noopener noreferrer nofollow" className="text-sm font-semibold text-lime underline-offset-2 hover:underline">See map</a> : null} />}
            <Row icon={<Tag size={19} />} main={e.fee ? `${peso(e.fee)} per player` : 'Free to play'} />
            {e.capacity ? <Row icon={<Users size={19} />} main={`${e.confirmed_seats} of ${e.capacity} spots taken`} sub={left ? `${left} ${left === 1 ? 'spot' : 'spots'} left` : 'Full. You can still join the waitlist.'}
              extra={<div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-elev"><div className="h-full rounded-full bg-lime transition-[width]" style={{ width: `${Math.min(100, (e.confirmed_seats / e.capacity) * 100)}%` }} /></div>} />
              : <Row icon={<Users size={19} />} main={`${e.confirmed_seats} confirmed`} />}
          </ul>
        </header>

        {e.mine && <MyPlace e={e} busy={busy} onCancel={cancel} onEdit={() => setJoining(true)} />}

        {e.details && <Note text={e.details} />}

        <section className="card mt-4 flex items-center gap-3 p-4" aria-label="Brought to you by">
          <Logo size={42} />
          <div className="min-w-0 flex-1">
            <div className="text-[0.6875rem] font-bold uppercase tracking-[.12em] text-mute">Hosted by</div>
            <div className="truncate text-lg font-semibold">{e.club.name}</div>
          </div>
          <Link to={`/c/${e.club.slug}`} className="shrink-0 text-sm font-semibold text-lime">See club</Link>
        </section>

        <section className="card mt-4 p-4" aria-label="Confirmed players">
          <h2 className="display text-[1.375rem]">Confirmed <span className="text-mute">· {e.confirmed_seats}</span></h2>
          {!e.confirmed.length && !slots ? <p className="mt-2 text-base text-sub">Nobody is confirmed yet.</p> : (
            <ul className="mt-3 grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-6">
              {e.confirmed.map((p, i) => <Seat key={i} p={p} />)}
              {Array.from({ length: Math.min(slots, 40) }, (_, i) => (
                <li key={`s${i}`} className="flex flex-col items-center" aria-hidden><span className="size-14 rounded-full border-2 border-dashed border-line/80" /></li>
              ))}
            </ul>
          )}
          {slots > 40 && <p className="mt-2 text-sm text-mute">{slots} open spots.</p>}
        </section>

        {e.waitlist.length > 0 && (
          <section className="card mt-4 p-4" aria-label="Waitlist">
            <h2 className="display text-[1.375rem]">Waitlist <span className="text-mute">· {e.waitlist_seats}</span></h2>
            <p className="mt-1 text-sm text-sub">{e.fee ? 'Waiting for the organizer to confirm them, usually after payment.' : 'They move up by themselves, in order, when a spot opens.'}</p>
            <ul className="mt-3 grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-6">{e.waitlist.map((p, i) => <Seat key={i} p={p} dim />)}</ul>
          </section>
        )}

        <button type="button" onClick={share} className="mx-auto mt-5 flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-sub hover:text-ink"><Share2 size={16} />Share this game</button>
      </div>

      <div className="safe-b fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate font-semibold">{dayLong(e.scheduled_at)} · {time(e.scheduled_at)}</div>
            <div className="flex items-center gap-1 text-sm text-sub"><Tag size={13} aria-hidden />{e.fee ? `${peso(e.fee)} per player` : 'Free'}</div>
          </div>
          {!open ? <span className="rounded-full bg-elev px-4 py-2.5 text-sm font-semibold text-sub">{e.state === 'active' ? 'Game is on now' : 'Game is over'}</span>
            : e.mine ? <span className={`flex items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-semibold ${e.mine.status === 'confirmed' ? 'bg-lime text-on-lime' : 'bg-gold/15 text-gold'}`}>
                {e.mine.status === 'confirmed' ? <><Check size={16} />You're in</> : <><Hourglass size={15} />On the waitlist</>}</span>
            : <Button size="lg" className="px-7" onClick={() => setJoining(true)}>{left === 0 ? 'Join waitlist' : 'Sign up'}</Button>}
        </div>
      </div>

      {joining && <JoinSheet e={e} signedIn={!!member} onClose={() => setJoining(false)} onDone={async () => { setJoining(false); await refresh() }} />}
    </AccountShell>
  )
}

function StatePill({ e, left }: { e: EventView; left: number | null }) {
  const [label, cls] = e.state === 'active' ? ['On now', 'bg-lime text-on-lime'] : e.state === 'closed' ? ['Over', 'bg-elev text-mute']
    : left === 0 ? ['Full · waitlist open', 'bg-gold/15 text-gold'] : ['Open', 'bg-lime/15 text-lime']
  return <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-bold uppercase tracking-wide ${cls}`}>{label}</span>
}

function Row({ icon, main, sub, extra }: { icon: React.ReactNode; main: string; sub?: string; extra?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-elev text-sub">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-base font-semibold leading-snug">{main}</div>
        {sub && <div className="text-sm text-sub">{sub}</div>}
        {extra}
      </div>
    </li>
  )
}

function Seat({ p, dim }: { p: Person; dim?: boolean }) {
  return (
    <li className={`flex min-w-0 flex-col items-center text-center ${dim ? 'opacity-80' : ''}`}>
      <span className={`relative rounded-full ${p.me ? 'ring-2 ring-lime ring-offset-2 ring-offset-surf' : ''}`}>
        <Avatar name={p.name} photo={p.photo_key} size={56} />
        {p.guests > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-gold px-1.5 text-[0.6875rem] font-bold leading-5 text-bg">+{p.guests}</span>}
      </span>
      <span className={`mt-1.5 w-full truncate text-sm ${p.me ? 'font-semibold text-lime' : 'text-ink'}`}>{p.me ? 'You' : p.name.split(' ')[0]}</span>
    </li>
  )
}

/** The organizer's note: how to pay, rules, refunds. Long notes fold so the players stay in view. */
function Note({ text }: { text: string }) {
  const long = text.length > 420 || text.split('\n').length > 10
  const [all, setAll] = useState(!long)
  return (
    <section className="card mt-4 p-4" aria-label="From the organizer">
      <div className="flex items-center gap-2 text-[0.6875rem] font-bold uppercase tracking-[.12em] text-gold"><Megaphone size={14} aria-hidden />From the organizer</div>
      <div className={`relative mt-2 ${all ? '' : 'max-h-64 overflow-hidden'}`}>
        <p className="whitespace-pre-line break-words text-base leading-relaxed">{text}</p>
        {!all && <div aria-hidden className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-surf to-transparent" />}
      </div>
      {long && <button type="button" onClick={() => setAll(!all)} className="mt-2 flex min-h-11 items-center gap-1 text-sm font-semibold text-lime">{all ? 'Show less' : 'Read all'}<ChevronDown size={16} className={all ? 'rotate-180' : ''} /></button>}
    </section>
  )
}

function MyPlace({ e, busy, onCancel, onEdit }: { e: EventView; busy: boolean; onCancel: () => void; onEdit: () => void }) {
  const m = e.mine!
  const yes = m.status === 'confirmed'
  return (
    <section className={`card mt-4 p-4 ${yes ? 'border-lime/60' : 'border-gold/50'}`} aria-label="Your place">
      <div className="flex items-start gap-3">
        <span className={`flex size-11 shrink-0 items-center justify-center rounded-full ${yes ? 'bg-lime text-on-lime' : 'bg-gold/15 text-gold'}`}>{yes ? <Check size={22} /> : <Clock size={20} />}</span>
        <div className="min-w-0 flex-1">
          <div className="text-lg font-semibold">{yes ? 'You are confirmed' : 'You are on the waitlist'}</div>
          <p className="text-base text-sub">{yes ? `See you on ${dayLong(e.scheduled_at)}. Scan the QR code at the courts when you arrive.`
            : e.fee ? `Pay ${peso(e.fee)}${m.guests ? ` each for you and your ${m.guests === 1 ? 'guest' : `${m.guests} guests`}` : ''} the way the organizer's note says. They confirm you after.` : 'The game is full. You move up by yourself when a spot opens.'}</p>
          {m.guests > 0 && <p className="mt-1 text-sm text-mute">With {m.guest_names.filter(Boolean).length ? m.guest_names.filter(Boolean).join(', ') : `${m.guests} ${m.guests === 1 ? 'guest' : 'guests'}`}</p>}
        </div>
      </div>
      {e.state === 'draft' && <div className="mt-3 flex gap-2">
        {!yes && <Button size="sm" variant="secondary" onClick={onEdit}>Change</Button>}
        <Button size="sm" variant="ghost" busy={busy} onClick={onCancel}>Take my name off</Button>
      </div>}
    </section>
  )
}

function JoinSheet({ e, signedIn, onClose, onDone }: { e: EventView; signedIn: boolean; onClose: () => void; onDone: () => void }) {
  const { call } = useMember()
  const toast = useToast()
  const [guests, setGuests] = useState(e.mine?.guests ?? 0)
  const [names, setNames] = useState<string[]>(e.mine?.guest_names ?? [])
  const [note, setNote] = useState(e.mine?.note ?? '')
  const [busy, setBusy] = useState(false)
  const total = e.fee * (1 + guests)
  const left = e.capacity ? e.capacity - e.confirmed_seats : null
  const send = async () => {
    setBusy(true)
    try {
      const r = await call<{ status: 'pending' | 'confirmed' }>('POST', `/api/e/${e.key}/join`, { guests, guest_names: names.slice(0, guests), note: note.trim() || null })
      toast.show(r.status === 'confirmed' ? 'You are in. See you there!' : e.fee ? 'You are on the list. Pay, then the organizer confirms you.' : 'You are on the waitlist. You move up when a spot opens.')
      onDone()
    } catch (x) { toast.show(x instanceof Error ? x.message : 'Could not sign up.', 'error') } finally { setBusy(false) }
  }
  if (!signedIn) return (
    <Sheet open onClose={onClose} title="Sign up for this game">
      <AccountForm intro={`Sign in or make a free player account to sign up for ${e.title}. It takes a minute.`} />
    </Sheet>
  )
  return (
    <Sheet open onClose={onClose} title={e.mine ? 'Change your sign-up' : left === 0 ? 'Join the waitlist' : 'Sign up'}
      footer={<Button className="flex-1" size="lg" busy={busy} onClick={send}><Check size={18} />{e.mine ? 'Save' : e.fee ? `Sign up · ${peso(total)}` : 'Sign up'}</Button>}>
      <ol className="mb-4 space-y-2 rounded-[var(--radius-card)] bg-elev/60 p-3 text-sm">
        {(e.fee ? [`Put your name down. You start on the waitlist.`, `Pay ${peso(e.fee)} per player the way the organizer's note says.`, 'The organizer confirms you. Then you show as Confirmed.']
          : left === 0 ? ['This game is free, but it is full.', 'Put your name down to join the waitlist.', 'You move up by yourself when a spot opens.']
          : ['This game is free. No payment needed.', 'Put your name down and you are confirmed right away.', 'Take your name off if you cannot come, so someone else can play.'])
          .map((t, i) => <li key={i} className="flex gap-2"><span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-lime text-[0.6875rem] font-bold text-on-lime">{i + 1}</span><span className="text-sub">{t}</span></li>)}
      </ol>
      {e.guests_max > 0 && (
        <div className="mb-4">
          <div className="flex items-center justify-between">
            <div><div className="font-semibold">Bringing friends?</div><div className="text-sm text-sub">Up to {e.guests_max} without an account.</div></div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" className="px-2.5" aria-label="One guest less" disabled={guests === 0} onClick={() => setGuests(guests - 1)}><Minus size={16} /></Button>
              <span className="tnum w-8 text-center text-lg font-bold">+{guests}</span>
              <Button size="sm" variant="secondary" className="px-2.5" aria-label="One guest more" disabled={guests >= e.guests_max} onClick={() => setGuests(guests + 1)}><Plus size={16} /></Button>
            </div>
          </div>
          {Array.from({ length: guests }, (_, i) => (
            <div key={i} className="mt-2"><Input placeholder={`Guest ${i + 1} name (optional)`} aria-label={`Guest ${i + 1} name`} maxLength={40} value={names[i] ?? ''}
              onChange={x => { const n = [...names]; n[i] = x.target.value; setNames(n) }} /></div>
          ))}
        </div>
      )}
      <Field label="Note to the organizer" hint={e.fee ? 'Optional. For example: paid by GCash, reference 1234.' : 'Optional.'}><Input maxLength={200} value={note} onChange={x => setNote(x.target.value)} /></Field>
    </Sheet>
  )
}
