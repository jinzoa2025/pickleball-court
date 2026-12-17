import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { renderSVG } from 'uqr'
import { CalendarPlus, Check, Copy, MapPin, Pause, Play as PlayIcon, QrCode, RefreshCw, LogOut, Share2, Trash2, UserPlus, Users } from 'lucide-react'
import type { ClubState, PlayerRow, ScheduledGame } from '@/lib/model'
import { useMember } from '@/lib/member'
import { can, useAuth, useOp } from '@/lib/session'
import { Avatar, Button, Field, Input, Segmented, Select, Sheet } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { StreakChip } from '@/components/StreakBadge'
import { MODE_LABEL, FORMAT_LABEL, type CompetitionMode, type MatchFormat } from '@/domain/types'

const fmt = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms)
const clock = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms)

/** Games on the calendar. Organizers add, start and cancel them. Players with an account say they are coming. */
export function ScheduleSection({ s }: { s: ClubState }) {
  const { auth } = useAuth()
  const { member, call } = useMember()
  const { run, pendingName } = useOp()
  const qc = useQueryClient()
  const toast = useToast()
  const admin = can(auth?.role, 'admin')
  const [adding, setAdding] = useState(false)
  const [inviting, setInviting] = useState<ScheduledGame | 'club' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [who, setWho] = useState<ScheduledGame | null>(null)
  if (!admin && !s.schedule.length) return null
  const photoOf = new Map(s.players.map(p => [p.id, p.photo_key]))
  const whoNow = who && s.schedule.find(g => g.id === who.id)
  const rsvp = async (g: ScheduledGame) => {
    setBusy(g.id)
    try { await call('POST', `/api/clubs/${s.club.slug}/rsvp`, { session_id: g.id, going: !g.i_am_going }); await qc.invalidateQueries({ queryKey: ['state'] }); void qc.invalidateQueries({ queryKey: ['me'] }) }
    catch (x) { toast.show(x instanceof Error ? x.message : 'Could not save.', 'error') } finally { setBusy(null) }
  }
  return (
    <section aria-label="Upcoming games" className="mt-6">
      <div className="mb-2.5 flex items-center justify-between">
        <h2 className="display text-[1.25rem]">Upcoming games</h2>
        {admin && <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={() => setInviting('club')}><UserPlus size={15} />Invite players</Button>
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}><CalendarPlus size={15} />Schedule a game</Button>
        </div>}
      </div>
      {!s.schedule.length ? <p className="card p-4 text-sm text-sub">Put games on the calendar with a date and time. Players see them in club search and on their profile, and say they are coming.</p> : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {s.schedule.map(g => {
            const full = !!g.capacity && g.going_count >= g.capacity
            return (
              <li key={g.id} className="card p-3.5">
                <div className="flex items-start gap-3">
                  <div className="flex size-12 shrink-0 flex-col items-center justify-center rounded-[var(--radius-btn)] bg-elev leading-none">
                    <span className="text-[0.625rem] font-bold uppercase text-lime">{new Intl.DateTimeFormat(undefined, { month: 'short' }).format(g.scheduled_at)}</span>
                    <span className="display text-xl">{new Date(g.scheduled_at).getDate()}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{g.title}</div>
                    <div className="text-xs text-mute">{fmt(g.scheduled_at)}{g.planned_end ? ` to ${clock(g.planned_end)}` : ''}</div>
                    {g.location && <div className="flex items-center gap-1 text-xs text-mute"><MapPin size={12} aria-hidden />{g.location}</div>}
                    <div className="mt-1 flex items-center gap-1 text-xs text-sub"><Users size={12} aria-hidden />{g.going_count} going{g.capacity ? ` of ${g.capacity}` : ''} · {MODE_LABEL[g.competition_mode]}</div>
                  </div>
                </div>
                {g.going.length > 0 && (
                  <button type="button" onClick={() => setWho(g)} aria-label={`See who is going to ${g.title}`}
                    className="mt-2.5 flex w-full items-center gap-2 rounded-[var(--radius-btn)] bg-elev/70 px-2.5 py-1.5 text-left transition hover:bg-elev">
                    <span className="flex -space-x-2">
                      {g.going.slice(0, 5).map((x, i) => <span key={i} className="rounded-full ring-2 ring-surf"><Avatar name={x.name} photo={x.photo_key ?? (x.player_id ? photoOf.get(x.player_id) : null)} size={28} /></span>)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-sub">{g.going.slice(0, 2).map(x => x.name.split(' ')[0]).join(', ')}{g.going.length > 2 ? ` and ${g.going.length - 2} more` : ''}</span>
                    <span className="shrink-0 text-xs font-semibold text-lime">See all</span>
                  </button>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {member && <Button size="sm" variant={g.i_am_going ? 'secondary' : 'primary'} busy={busy === g.id} disabled={full && !g.i_am_going} onClick={() => rsvp(g)}>{g.i_am_going ? <><Check size={14} />Going</> : full ? 'Full' : "I'm going"}</Button>}
                  {admin && <Button size="sm" variant="secondary" onClick={() => setInviting(g)}><Share2 size={14} />Share</Button>}
                  {admin && !s.live && <Button size="sm" busy={pendingName === 'startScheduled'} onClick={() => run('startScheduled', { session_id: g.id }, { success: 'Session started. Show the check-in code at the courts.' })}><PlayIcon size={14} />Start now</Button>}
                  {admin && <Button size="sm" variant="ghost" onClick={() => { if (confirm(`Cancel ${g.title} on ${fmt(g.scheduled_at)}? Players who said they are coming will see it is gone.`)) void run('cancelScheduled', { session_id: g.id }, { success: 'Game cancelled.' }) }}><Trash2 size={14} />Cancel</Button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <Sheet open={!!whoNow} onClose={() => setWho(null)} title={whoNow ? `Going to ${whoNow.title}` : 'Going'}>
        {whoNow && <>
          <p className="mb-3 text-sm text-sub">{fmt(whoNow.scheduled_at)} · {whoNow.going_count} going{whoNow.capacity ? ` of ${whoNow.capacity}` : ''}</p>
          <ul className="divide-y divide-line">
            {whoNow.going.map((x, i) => (
              <li key={i} className="flex items-center gap-3 py-2">
                <Avatar name={x.name} photo={x.photo_key ?? (x.player_id ? photoOf.get(x.player_id) : null)} size={36} />
                <span className="min-w-0 flex-1 truncate font-medium">{x.name}</span>
                <span className="tnum text-xs text-mute">{i + 1}</span>
              </li>
            ))}
          </ul>
        </>}
      </Sheet>
      {adding && <ScheduleSheet onClose={() => setAdding(false)} s={s} />}
      {inviting && <InviteSheet s={s} game={inviting === 'club' ? null : inviting} onClose={() => setInviting(null)} />}
    </section>
  )
}

function ScheduleSheet({ onClose, s }: { onClose: () => void; s: ClubState }) {
  const { run, pending } = useOp()
  const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(18, 0, 0, 0)
  const [title, setTitle] = useState('Open play')
  const [at, setAt] = useState(local(tomorrow))
  const [hours, setHours] = useState('3')
  const [location, setLocation] = useState(s.club.area ?? '')
  const [spots, setSpots] = useState('')
  const [courts, setCourts] = useState('2')
  const [mode, setMode] = useState<CompetitionMode>('balanced')
  const [format, setFormat] = useState<MatchFormat>('open')
  const start = at ? new Date(at).getTime() : NaN
  const save = async () => {
    const r = await run('scheduleSession', {
      title: title.trim() || 'Open play', scheduled_at: start, planned_end: Number(hours) ? start + Number(hours) * 3_600_000 : null,
      location: location.trim() || null, capacity: spots ? Number(spots) : null, court_count: Number(courts), mode, format,
    }, { success: 'Game is on the calendar.' })
    if (r) onClose()
  }
  return (
    <Sheet open onClose={onClose} title="Schedule a game" footer={<Button className="flex-1" busy={pending} disabled={!Number.isFinite(start)} onClick={save}><CalendarPlus size={17} />Add to calendar</Button>}>
      <div className="space-y-4">
        <Field label="Name"><Input value={title} onChange={e => setTitle(e.target.value)} maxLength={80} /></Field>
        <div className="grid grid-cols-[1fr_110px] gap-2">
          <Field label="Date and start time"><Input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} /></Field>
          <Field label="Hours"><Select value={hours} onChange={e => setHours(e.target.value)}>{['1', '1.5', '2', '2.5', '3', '4', '5', '6'].map(h => <option key={h}>{h}</option>)}</Select></Field>
        </div>
        <Field label="Place" hint="Venue or courts. Optional."><Input value={location} onChange={e => setLocation(e.target.value)} maxLength={120} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Spots" hint="Leave empty for no limit."><Input type="number" inputMode="numeric" min={4} max={300} value={spots} onChange={e => setSpots(e.target.value)} /></Field>
          <Field label="Courts"><Select value={courts} onChange={e => setCourts(e.target.value)}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</Select></Field>
        </div>
        <Segmented label="Teams" value={mode} onChange={setMode} options={(['pure_random', 'balanced', 'competitive'] as const).map(m => ({ value: m, label: MODE_LABEL[m] }))} />
        <Field label="Format"><Select value={format} onChange={e => setFormat(e.target.value as MatchFormat)}>{(['open', 'mixed', 'mens', 'womens', 'gender_separated'] as const).map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</Select></Field>
      </div>
    </Sheet>
  )
}

/** The club's invite link, ready to send to a group chat. People who open it see the games and join without waiting for a yes. */
export function InviteSheet({ s, game, onClose }: { s: ClubState; game: ScheduledGame | null; onClose: () => void }) {
  const { run, pending } = useOp()
  const toast = useToast()
  const [key, setKey] = useState<string | null>(null)
  const make = async (renew: boolean) => { const r = await run<{ key: string }>('inviteLink', { renew }, renew ? { success: 'New link made. The old link no longer lets people in.' } : {}); if (r) setKey(r.key) }
  const asked = useRef(false)
  useEffect(() => { if (!asked.current) { asked.current = true; void make(false) } })
  const url = key ? `${location.origin}/c/${s.club.slug}?i=${key}${game ? `&g=${game.id}` : ''}` : ''
  const text = game
    ? `Join us for ${game.title} with ${s.club.name}.\n${fmt(game.scheduled_at)}${game.planned_end ? ` to ${clock(game.planned_end)}` : ''}${game.location ? `\n${game.location}` : ''}\n\nOpen the link and make your account. When the club says yes, tap "I'm going":`
    : `Join ${s.club.name} on PickleHub.\nOpen the link and make your account. When the club says yes, tap "I'm going" on a game:`
  const svg = useMemo(() => (url ? renderSVG(url, { ecc: 'L', boostEcc: true, border: 4, pixelSize: 10, whiteColor: '#ffffff', blackColor: '#000000' }) : ''), [url])
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: s.club.name, text, url }); return } catch (e) { if ((e as Error).name === 'AbortError') return } }
    await navigator.clipboard.writeText(`${text}\n${url}`); toast.show('Message and link copied. Paste them in your group chat.')
  }
  return (
    <Sheet open onClose={onClose} title={game ? 'Share this game' : 'Invite players'} wide footer={<Button className="flex-1" size="lg" disabled={!url} onClick={share}><Share2 size={18} />Send to a group chat</Button>}>
      <p className="text-base text-sub">Send this link in Messenger, Viber or any group chat. People who open it make an account and ask to join {s.club.name}. You say yes to each one in Admin. Then they can tap "I'm going".</p>
      <div className="mt-4 rounded-[var(--radius-card)] border border-line bg-bg p-3">
        <p className="whitespace-pre-line text-base">{text}</p>
        <p className="mt-1 break-all text-base font-semibold text-lime">{url || 'Making the link'}</p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={!url} onClick={async () => { await navigator.clipboard.writeText(`${text}\n${url}`); toast.show('Message and link copied.') }}><Copy size={15} />Copy message</Button>
        <Button variant="secondary" disabled={!url} onClick={async () => { await navigator.clipboard.writeText(url); toast.show('Link copied.') }}><Copy size={15} />Copy link only</Button>
      </div>
      <p className="mt-5 text-sm font-semibold">Or let people scan it from your phone</p>
      <div className="mx-auto mt-2 w-full max-w-[260px] rounded-[10px] bg-white p-3">
        {svg ? <div className="[&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} role="img" aria-label="Invite QR code" /> : <div className="aspect-square" />}
      </div>
      <div className="mt-4 border-t border-line pt-3">
        <Button variant="ghost" size="sm" busy={pending} onClick={() => make(true)}><RefreshCw size={14} />Make a new link</Button>
        <p className="mt-1 text-sm text-mute">Do this if the link reached people who should not see your club. The old link stops working. People who already joined stay in the club.</p>
      </div>
    </Sheet>
  )
}

/** The QR code that staff show at the courts. Players scan it with the phone camera and go straight into the queue. */
export function CheckinQrSheet({ s, onClose }: { s: ClubState; onClose: () => void }) {
  const { run, pending } = useOp()
  const toast = useToast()
  const live = s.live!
  const [key, setKey] = useState<string | null>(live.session.checkin_key ?? null)
  const make = async (renew: boolean) => { const r = await run<{ key: string }>('checkinLink', { session_id: live.session.id, renew }, renew ? { success: 'New code made. The old one no longer works.' } : {}); if (r) setKey(r.key) }
  const asked = useRef(false)
  useEffect(() => { if ((!key || key.length > 12) && !asked.current) { asked.current = true; void make(false) } })
  // A short, plain https link keeps the code small (fewer, bigger squares), so phone cameras pick it up fast, also from a projector.
  const url = key ? `${location.origin}/q/${key}` : ''
  const svg = useMemo(() => (url ? renderSVG(url, { ecc: 'L', boostEcc: true, border: 4, pixelSize: 10, whiteColor: '#ffffff', blackColor: '#000000' }) : ''), [url])
  return (
    <Sheet open onClose={onClose} title="Check-in QR code" wide footer={<Button className="flex-1" onClick={onClose}>Done</Button>}>
      <p className="text-sm text-sub">Players scan this with their phone camera. They sign in once and join the queue for <span className="text-ink">{live.session.title}</span> right away. New players join the club too.</p>
      <div className="mx-auto mt-4 w-full max-w-[340px] rounded-[10px] bg-white p-3 shadow-[0_0_40px_rgba(210,248,117,.25)]">
        {svg ? <div className="[&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} role="img" aria-label="Check-in QR code" /> : <div className="aspect-square" />}
      </div>
      <p className="mt-3 text-center font-semibold">{s.club.name}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={!url} onClick={async () => { await navigator.clipboard.writeText(url); toast.show('Link copied.') }}><Copy size={15} />Copy link</Button>
        <Button variant="ghost" busy={pending} onClick={() => make(true)}><RefreshCw size={15} />New code</Button>
      </div>
      <p className="mt-2 text-xs text-mute">Make a new code if a photo of this one was shared outside the courts. Each session gets its own code.</p>
    </Sheet>
  )
}

/** For a player signed in with their own account: their place in the queue, and Rest or Leave. */
export function MyQueueCard({ s, byId, standbyUntil = null }: { s: ClubState; byId: Map<string, PlayerRow>; standbyUntil?: number | null }) {
  const { run, pendingName } = useOp()
  const live = s.live!, pid = s.me.player_id
  if (!pid) return null
  const me = byId.get(pid)
  const q = live.queue.find(x => x.player_id === pid && x.state !== 'left')
  const waiting = live.queue.filter(x => x.state === 'waiting').sort((a, b) => a.eligible_since - b.eligible_since || a.queue_order - b.queue_order)
  const place = q?.state === 'waiting' ? waiting.findIndex(x => x.player_id === pid) + 1 : 0
  const args = { session_id: live.session.id, player_id: pid }
  const onDeck = place > 0 && place <= 4
  const standby = standbyUntil !== null
  const title = !q ? 'Not checked in yet' : q.state === 'waiting' ? (onDeck ? 'You are on deck' : `${place - 1} ahead of you`)
    : q.state === 'reserved' ? 'You are called to a court' : q.state === 'playing' ? 'On court now' : 'Resting'
  const sub = !q ? 'Scan the QR code at the courts to join the line.'
    : standby && q.state === 'waiting' ? (standbyUntil ? `Play starts at ${new Date(standbyUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Your place is saved.` : 'Play starts soon. Your place is saved.')
    : q.state === 'waiting' ? (onDeck ? 'Get your paddle ready. You play in one of the next games.' : 'We will show a big card when it is your turn.')
    : q.state === 'resting' ? 'Tap Back in when you are ready to play.' : null
  // the ring fills as you move up the line
  const ring = place ? Math.max(0.08, 1 - (place - 1) / Math.max(4, waiting.length)) : q?.state === 'playing' || q?.state === 'reserved' ? 1 : 0
  return (
    <section className={`my-queue card rise-in relative mt-3 overflow-hidden p-3.5 ${onDeck ? 'is-deck border-lime/50' : 'border-lime/25'}`}>
      <div className="flex items-center gap-3">
        <div className="relative size-14 shrink-0">
          <svg viewBox="0 0 56 56" className="absolute inset-0 -rotate-90" aria-hidden>
            <circle cx="28" cy="28" r="25" className="fill-none stroke-line" strokeWidth="4" />
            <circle cx="28" cy="28" r="25" className="place-ring fill-none stroke-lime" strokeWidth="4" strokeLinecap="round" pathLength={100} strokeDasharray="100" style={{ strokeDashoffset: 100 - ring * 100 }} />
          </svg>
          <div className="absolute inset-[6px] flex items-center justify-center overflow-hidden rounded-full">
            {place ? <span key={place} className="num-pop display tnum text-[1.5rem] text-lime" aria-label={`Number ${place} in line`}>#{place}</span>
              : <Avatar name={me?.display_name ?? s.me.label} photo={me?.photo_key} size={44} zoom={false} />}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[0.6875rem] font-bold uppercase tracking-[.12em] text-mute">{me?.display_name ?? 'You'}</div>
          <div className="font-semibold leading-snug">{title}</div>
          {sub && <div className="text-xs leading-snug text-sub">{sub}</div>}
          {s.me.streak && <div className="mt-1"><StreakChip s={s.me.streak} /></div>}
        </div>
      </div>
      {q && (q.state === 'waiting' || q.state === 'resting') && (
        <div className="mt-3 flex gap-2">
          {q.state === 'waiting' && <Button size="sm" variant="secondary" className="flex-1" busy={pendingName === 'setResting'} onClick={() => run('setResting', { ...args, resting: true }, { success: 'Resting. Tap Back in when you are ready.' })}><Pause size={14} />Rest</Button>}
          {q.state === 'resting' && <Button size="sm" className="flex-1" busy={pendingName === 'setResting'} onClick={() => run('setResting', { ...args, resting: false }, { success: 'You are back in the queue.' })}><PlayIcon size={14} />Back in</Button>}
          <Button size="sm" variant="ghost" busy={pendingName === 'checkOut'} onClick={() => run('checkOut', args, { success: 'You left the queue. See you next time.' })}><LogOut size={14} />Leave</Button>
        </div>
      )}
    </section>
  )
}

export function QrButton({ onClick, compact }: { onClick: () => void; compact?: boolean }) {
  return <Button variant="secondary" size="sm" className={compact ? 'px-2.5' : ''} aria-label="Check-in QR" onClick={onClick}><QrCode size={15} />{compact ? 'QR' : 'Check-in QR'}</Button>
}
