import { useMemo, useState } from 'react'
import { renderSVG } from 'uqr'
import { Banknote, Check, ClipboardList, Copy, ExternalLink, Hourglass, Megaphone, Pencil, Share2, Trash2, Undo2, UserCheck } from 'lucide-react'
import type { ClubState, GameEvent, ScheduledGame, Signup } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Avatar, Button, Field, Input, Segmented, Sheet, Toggle } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { peso } from '@/lib/format'

const fmt = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms)
export const eventUrl = (key: string) => `${location.origin}/e/${key}`
const seats = (x: { guests: number }) => 1 + x.guests
/** "17 people + 3 friends": names on the list, and the extra spots their friends take */
const people = (list: { guests: number }[]) => {
  const friends = list.reduce((n, x) => n + x.guests, 0)
  return `${list.length} ${list.length === 1 ? 'person' : 'people'}${friends ? ` + ${friends} ${friends === 1 ? 'friend' : 'friends'}` : ''}`
}
const areaCls = 'w-full min-h-28 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2.5 text-ink placeholder:text-mute focus:border-lime/70 focus:outline-none'

export interface EventFields { fee: string; guests_max: string; map_url: string; details: string; announce: boolean }
export const blankEvent = (e?: GameEvent | null): EventFields => ({ fee: e?.fee ? String(e.fee) : '', guests_max: String(e?.guests_max ?? 1), map_url: e?.map_url ?? '', details: e?.details ?? '', announce: !e })
export const eventPayload = (f: EventFields) => ({ fee: f.fee ? Number(f.fee) : 0, guests_max: Number(f.guests_max), map_url: f.map_url.trim() || null, details: f.details.trim() || null, announce: f.announce && !!f.details.trim() })

/** Price, guests, map and the organizer's note. Used when scheduling a game and when changing its page. */
export function EventFieldsForm({ f, set }: { f: EventFields; set: (f: EventFields) => void }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Price per player" hint="In pesos. Empty for a free game."><Input type="number" inputMode="numeric" min={0} max={100000} placeholder="180" value={f.fee} onChange={e => set({ ...f, fee: e.target.value })} /></Field>
        <Field label="Map link" hint="Optional. Google Maps link."><Input type="url" inputMode="url" placeholder="https://maps.app.goo.gl/…" value={f.map_url} onChange={e => set({ ...f, map_url: e.target.value })} /></Field>
      </div>
      <p className="-mt-2 text-xs text-mute">{Number(f.fee) > 0 ? 'Paid game: players wait on the list until you confirm them after they pay.' : 'Free game: players are confirmed right away while spots are open, then join a waitlist that moves up by itself.'}</p>
      <Segmented label="Friends each player may bring" value={f.guests_max} onChange={v => set({ ...f, guests_max: v })}
        options={[{ value: '0', label: 'No guests' }, { value: '1', label: '+1' }, { value: '2', label: '+2' }, { value: '3', label: '+3' }]} />
      <Field label="Note for players" hint="How to pay, rules, cancellation and game flow. Shows on the sign-up page.">
        <textarea className={areaCls} rows={7} maxLength={4000} value={f.details} onChange={e => set({ ...f, details: e.target.value })}
          placeholder={'Pay first to secure your slot.\nPay via GCash: 09XX XXX XXXX (Name)\nNo cancellation 1 day before the game.\nRace to 11, no deuce.'} />
      </Field>
      <Toggle checked={f.announce} onChange={v => set({ ...f, announce: v })} label="Post the note as an announcement" hint="Club members see it in club news with a new-news badge." disabled={!f.details.trim()} />
    </div>
  )
}

/** Change the page of a game: price, guests, map and note. Also makes a page for a game from before pages existed. */
export function EventEditSheet({ g, onClose }: { g: ScheduledGame; onClose: () => void }) {
  const { run, pending } = useOp()
  const [f, setF] = useState(() => blankEvent(g.event))
  const save = async () => {
    const r = await run('saveEvent', { session_id: g.id, ...eventPayload(f) }, { success: f.announce && f.details.trim() ? 'Saved and posted to club news.' : 'Sign-up page saved.' })
    if (r) onClose()
  }
  return (
    <Sheet open onClose={onClose} title={g.event ? 'Change sign-up page' : 'Make a sign-up page'} footer={<Button className="flex-1" busy={pending} onClick={save}><Check size={17} />Save</Button>}>
      <p className="mb-3 text-sm text-sub">{g.title} · {fmt(g.scheduled_at)}</p>
      <EventFieldsForm f={f} set={setF} />
    </Sheet>
  )
}

/** The sign-up list of one game: confirm players after they pay, mark paid, move back to the waitlist, remove. */
export function SignupsSheet({ s, g, onClose }: { s: ClubState; g: ScheduledGame; onClose: () => void }) {
  const { run, pendingName } = useOp()
  const toast = useToast()
  const [editing, setEditing] = useState(false)
  const [sharing, setSharing] = useState(false)
  const list = g.signups ?? []
  const confirmed = list.filter(x => x.status === 'confirmed'), waiting = list.filter(x => x.status === 'pending')
  const taken = confirmed.reduce((n, x) => n + seats(x), 0)
  const paidCount = confirmed.filter(x => x.paid).length
  const free = !g.event?.fee
  const decide = async (x: Signup, args: { status?: Signup['status'] | 'cancelled'; paid?: boolean }, success: string) => {
    let over = false
    if (args.status === 'confirmed' && g.capacity && taken + seats(x) > g.capacity) {
      if (!confirm(`Confirming ${x.name}${x.guests ? ` and ${x.guests === 1 ? 'a guest' : `${x.guests} guests`}` : ''} goes over the ${g.capacity} spots. Confirm anyway?`)) return
      over = true
    }
    await run('decideSignup', { signup_id: x.id, ...args, ...(over ? { over } : {}) }, { success })
  }
  const remove = (x: Signup) => { if (confirm(free ? `Take ${x.name} off the list?` : `Take ${x.name} off the list? Check your refund rules first if they paid.`)) void decide(x, { status: 'cancelled' }, `${x.name} is off the list.`) }
  if (!g.event) return null
  const row = (x: Signup) => (
    <li key={x.id} className="py-3">
      <div className="flex items-start gap-3">
        <span className="relative"><Avatar name={x.name} photo={x.photo_key} size={40} />{x.guests > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-gold px-1 text-[0.625rem] font-bold leading-4 text-bg">+{x.guests}</span>}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><span className="truncate font-semibold">{x.name}</span>
            {x.status === 'confirmed' && !free && <span className={`shrink-0 rounded-full px-1.5 text-[0.625rem] font-bold uppercase leading-5 ${x.paid ? 'bg-lime/15 text-lime' : 'bg-elev text-mute'}`}>{x.paid ? 'Paid' : 'Not paid'}</span>}</div>
          {x.guests > 0 && <div className="text-xs text-sub">With {x.guest_names.join(', ')}</div>}
          {x.note && <div className="mt-0.5 break-words text-xs text-sub">“{x.note}”</div>}
          <div className="text-[0.6875rem] text-mute">Signed up {fmt(x.at)}</div>
        </div>
      </div>
      {/* one tidy row on a phone: the main actions on the left, a small Remove icon on the right */}
      <div className="mt-2 flex items-center gap-1.5 sm:pl-[52px]">
        {x.status === 'pending' && !free && <Button size="sm" busy={pendingName === 'decideSignup'} onClick={() => decide(x, { status: 'confirmed', paid: true }, `${x.name} is confirmed and marked paid.`)}><UserCheck size={14} />Paid · confirm</Button>}
        {x.status === 'pending' && !free && <Button size="sm" variant="secondary" onClick={() => decide(x, { status: 'confirmed' }, `${x.name} is confirmed.`)}>Confirm, not paid</Button>}
        {x.status === 'pending' && free && <Button size="sm" busy={pendingName === 'decideSignup'} onClick={() => decide(x, { status: 'confirmed' }, `${x.name} is confirmed.`)}><UserCheck size={14} />Confirm</Button>}
        {x.status === 'confirmed' && !free && <Button size="sm" variant="secondary" onClick={() => decide(x, { paid: !x.paid }, x.paid ? `${x.name} is marked not paid.` : `${x.name} is marked paid.`)}><Banknote size={14} />{x.paid ? 'Mark not paid' : 'Mark paid'}</Button>}
        {x.status === 'confirmed' && <Button size="sm" variant="ghost" onClick={() => decide(x, { status: 'pending' }, `${x.name} is back on the waitlist.`)}><Undo2 size={14} />Waitlist</Button>}
        <Button size="sm" variant="ghost" aria-label={`Remove ${x.name}`} title="Remove" className="ml-auto size-9 shrink-0 px-0! text-mute hover:text-err" onClick={() => remove(x)}><Trash2 size={16} /></Button>
      </div>
    </li>
  )
  return (
    <>
      <Sheet open={!editing && !sharing} onClose={onClose} title={`Sign-ups · ${g.title}`} wide
        footer={<><Button variant="secondary" className="flex-1" onClick={() => setEditing(true)}><Pencil size={16} />Change page</Button><Button className="flex-1" onClick={() => setSharing(true)}><Share2 size={16} />Share link</Button></>}>
        <p className="text-sm text-sub">{fmt(g.scheduled_at)} · {g.event.fee ? `${peso(g.event.fee)} per player` : 'Free game, players are confirmed right away'}</p>
        <div className={`mt-3 grid gap-2 ${free ? 'grid-cols-2' : 'grid-cols-3'}`}>
          <Count label="Spots taken" value={g.capacity ? `${taken}/${g.capacity}` : String(taken)} accent />
          <Count label={waiting.length === 1 ? 'Person waiting' : 'People waiting'} value={String(waiting.length)} />
          {!free && <Count label="People paid" value={`${paidCount}/${confirmed.length}`} />}
        </div>
        <a href={eventUrl(g.event.share_key)} target="_blank" rel="noopener noreferrer" className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-lime"><ExternalLink size={14} />Open the page players see</a>
        {!list.length && <p className="card mt-4 p-4 text-sm text-sub">Nobody signed up yet. Share the link in your group chat.</p>}
        {waiting.length > 0 && <>
          <h3 className="mt-5 flex items-center gap-1.5 font-semibold"><Hourglass size={15} className="text-gold" />Waitlist · {people(waiting)}</h3>
          <p className="text-xs text-mute">{free ? 'The game is full. People here move up by themselves when a spot opens, or you can confirm one now.' : 'Confirm each player once they pay. Confirmed players can check in on the day.'}</p>
          <ul className="divide-y divide-line">{waiting.map(row)}</ul>
        </>}
        {confirmed.length > 0 && <>
          <h3 className="mt-5 flex items-center gap-1.5 font-semibold"><Check size={16} className="text-lime" />Confirmed · {people(confirmed)}</h3>
          <ul className="divide-y divide-line">{confirmed.map(row)}</ul>
        </>}
      </Sheet>
      {editing && <EventEditSheet g={g} onClose={() => setEditing(false)} />}
      {sharing && <ShareEventSheet s={s} g={g} onClose={() => setSharing(false)} onCopied={() => toast.show('Copied.')} />}
    </>
  )
}

function Count({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return <div className="rounded-[var(--radius-btn)] bg-elev/70 px-3 py-2 text-center"><div className={`display tnum text-xl ${accent ? 'text-lime' : ''}`}>{value}</div><div className="text-[0.6875rem] font-semibold uppercase tracking-wide text-mute">{label}</div></div>
}

/** The sign-up link with a ready message for Messenger or Viber, and a QR code. */
export function ShareEventSheet({ s, g, onClose, onCopied }: { s: ClubState; g: ScheduledGame; onClose: () => void; onCopied: () => void }) {
  const url = eventUrl(g.event!.share_key)
  const text = `${g.title} with ${s.club.name}\n${fmt(g.scheduled_at)}${g.location ? `\n${g.location}` : ''}\n${g.event!.fee ? `${peso(g.event!.fee)} per player` : 'Free'}${g.capacity ? ` · ${g.capacity} spots` : ''}\n\nSign up here:`
  const svg = useMemo(() => renderSVG(url, { ecc: 'L', boostEcc: true, border: 4, pixelSize: 10, whiteColor: '#ffffff', blackColor: '#000000' }), [url])
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: g.title, text, url }); return } catch (e) { if ((e as Error).name === 'AbortError') return } }
    await navigator.clipboard.writeText(`${text}\n${url}`); onCopied()
  }
  return (
    <Sheet open onClose={onClose} title="Share the sign-up page" wide footer={<Button className="flex-1" size="lg" onClick={share}><Share2 size={18} />Send to a group chat</Button>}>
      <p className="text-base text-sub">Anyone with this link sees the game, the note and who is confirmed. They sign up with a free player account{g.event!.fee ? ', and you confirm them once they pay' : ' and are confirmed right away while spots are open'}.</p>
      <div className="mt-4 rounded-[var(--radius-card)] border border-line bg-bg p-3">
        <p className="whitespace-pre-line text-base">{text}</p>
        <p className="mt-1 break-all text-base font-semibold text-lime">{url}</p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={async () => { await navigator.clipboard.writeText(`${text}\n${url}`); onCopied() }}><Copy size={15} />Copy message</Button>
        <Button variant="secondary" onClick={async () => { await navigator.clipboard.writeText(url); onCopied() }}><Copy size={15} />Copy link only</Button>
      </div>
      <div className="mx-auto mt-5 w-full max-w-[240px] rounded-[10px] bg-white p-3"><div className="[&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} role="img" aria-label="Sign-up page QR code" /></div>
    </Sheet>
  )
}

/** On the day: confirmed players who are not in the queue yet, with one tap to check them in (guests too). */
export function SignupCheckIn({ s }: { s: ClubState }) {
  const { run, pendingName } = useOp()
  const live = s.live
  const list = (live?.signups ?? []).filter(x => !x.checked_in)
  if (!live || !list.length) return null
  const people = list.reduce((n, x) => n + seats(x), 0)
  return (
    <section className="card mb-3 border-lime/40 p-3.5" aria-label="Signed up players">
      <div className="flex items-center gap-2">
        <ClipboardList size={18} className="text-lime" aria-hidden />
        <h3 className="flex-1 font-semibold">Signed up · {people} not checked in</h3>
        <Button size="sm" busy={pendingName === 'checkInSignups'} onClick={() => run('checkInSignups', { session_id: live.session.id }, { success: 'Signed-up players are in the queue.' })}>Check in all</Button>
      </div>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {list.map(x => (
          <li key={x.id}>
            <button type="button" onClick={() => run('checkInSignups', { session_id: live.session.id, signup_ids: [x.id] }, { success: `${x.name}${x.guests ? ' and guests are' : ' is'} in the queue.` })}
              className="flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-bg py-1 pl-1 pr-3 text-sm transition hover:border-lime/60">
              <Avatar name={x.name} photo={x.photo_key} size={28} />{x.name.split(' ')[0]}{x.guests > 0 && <span className="text-gold">+{x.guests}</span>}
              {!x.paid && !!live.event_fee && <span className="text-[0.625rem] font-bold uppercase text-mute">Not paid</span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-mute">Tap a name when they arrive, or check in everyone at once.</p>
    </section>
  )
}

export function EventBadge({ g }: { g: ScheduledGame }) {
  if (!g.event) return null
  const list = g.signups ?? []
  const c = list.filter(x => x.status === 'confirmed').reduce((n, x) => n + seats(x), 0), w = list.filter(x => x.status === 'pending').length
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
      <span className={`rounded-full px-2 py-0.5 font-semibold ${g.event.fee ? 'bg-gold/15 text-gold' : 'bg-lime/15 text-lime'}`}>{peso(g.event.fee)}</span>
      <span className="text-sub">{g.capacity ? `${c} of ${g.capacity} spots taken` : `${c} ${c === 1 ? 'spot' : 'spots'} taken`}</span>
      {w > 0 && <span className="font-semibold text-gold">· {w} {w === 1 ? 'person' : 'people'} waiting</span>}
      {g.event.details && <span className="flex items-center gap-0.5 text-mute"><Megaphone size={11} aria-hidden />Note</span>}
    </div>
  )
}
