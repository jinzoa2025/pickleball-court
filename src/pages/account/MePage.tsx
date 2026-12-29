import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Calendar, CalendarDays, Camera, Check, ChevronRight, Monitor, Globe, KeyRound, LogOut, MapPin, QrCode, Search, Trash2, Trophy } from 'lucide-react'
import { CourtScene } from '@/components/Court3DLazy'
import { useMe, useMember, type ClubAuthReply, type MyGame, type MySignup, type Profile } from '@/lib/member'
import { useAuth } from '@/lib/session'
import type { MemberGender } from '@/lib/model'
import { squarePhoto } from '@/lib/photo'
import { Avatar, Button, Empty, Field, Input, RankTag, Sheet, Spinner } from '@/components/ui'
import { ordinal, peso } from '@/lib/format'
import { InstallEntry } from '@/components/Install'
import { useToast } from '@/components/Toast'
import { AccountForm } from './AccountForm'
import { AccountShell, endTime, gameTime } from './Shell'
import { DisplayChoice } from '@/lib/display'
import { StreakCard, StreakChip } from '@/components/StreakBadge'
import { RoleBadge, SiteAdminBadge } from '@/components/RoleBadge'

export const GENDER_OPTIONS: { value: 'male' | 'female'; label: string }[] = [{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }]
/** Older profiles may hold a value that is no longer offered; those read as not set. */
export const genderText = (g: MemberGender) => GENDER_OPTIONS.find(o => o.value === g)?.label ?? 'Gender not set'
const pickedGender = (g: MemberGender) => (g === 'male' || g === 'female' ? g : null)

export function MePage() {
  const { member } = useMember()
  const me = useMe()
  if (!member) return (
    <AccountShell>
      <p className="eyebrow">Player account</p>
      <h1 className="display mt-1 text-[2.75rem]">Your profile</h1>
      <p className="mb-5 mt-1 text-sub">One account for every club. Join clubs, check in with a QR code and see your games.</p>
      <AccountForm />
      <DisplayChoice className="mt-5" />
      <div className="mt-4"><InstallEntry variant="card" /></div>
      <PlayerPerks />
    </AccountShell>
  )
  if (me.isLoading || !me.data) return <AccountShell><Spinner /></AccountShell>
  return (
    <AccountShell>
      <ProfileCard p={me.data.member} />
      {me.data.site_admin && (
        <Link to="/site" className="card mt-4 flex items-center gap-3 p-4 transition hover:border-lime/50">
          <span className="flex size-10 items-center justify-center rounded-[var(--radius-card)] bg-ink text-bg"><Globe size={20} aria-hidden /></span>
          <span className="min-w-0 flex-1"><SiteAdminBadge /><span className="block text-sm text-sub">Every club and account on PickleHub</span></span>
          <ChevronRight size={18} className="text-mute" aria-hidden />
        </Link>
      )}
      <div className="mt-4"><InstallEntry variant="card" /></div>
      {me.data.clubs.filter(c => c.streak).slice(0, 2).map(c => <div key={c.club_id} className="mt-4"><StreakCard s={c.streak!} club={me.data!.clubs.length > 1 ? c.name : undefined} /></div>)}
      <MyRanks />
      <MyClubs />
      {!!me.data.signups?.length && <MySignups list={me.data.signups} />}
      <Upcoming games={me.data.upcoming} />
      <h2 className="display mb-2 mt-6 text-2xl">Text and colours</h2>
      <DisplayChoice />
      <AccountActions />
    </AccountShell>
  )
}

function ProfileCard({ p }: { p: Profile }) {
  const { call } = useMember()
  const qc = useQueryClient()
  const toast = useToast()
  const file = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(p.display_name)
  const [area, setArea] = useState(p.area ?? '')
  const [gender, setGender] = useState<'male' | 'female' | null>(pickedGender(p.gender))
  const [busy, setBusy] = useState<'save' | 'photo' | null>(null)
  useEffect(() => { setName(p.display_name); setArea(p.area ?? ''); setGender(pickedGender(p.gender)) }, [p])
  const dirty = name.trim() !== p.display_name || area.trim() !== (p.area ?? '') || gender !== pickedGender(p.gender)

  const photo = async (f: File | null) => {
    if (!f) return
    setBusy('photo')
    try { await call('POST', '/api/me/photo', { image: await squarePhoto(f) }); await qc.invalidateQueries({ queryKey: ['me'] }); void qc.invalidateQueries({ queryKey: ['state'] }); toast.show('Photo updated.') }
    catch (x) { toast.show(x instanceof Error ? x.message : 'Could not upload the photo.', 'error') }
    finally { setBusy(null); if (file.current) file.current.value = '' }
  }
  const removePhoto = async () => {
    setBusy('photo')
    try { await call('POST', '/api/me/photo', { image: null }); await qc.invalidateQueries({ queryKey: ['me'] }); void qc.invalidateQueries({ queryKey: ['state'] }) }
    catch (x) { toast.show(x instanceof Error ? x.message : 'Could not remove the photo.', 'error') } finally { setBusy(null) }
  }
  const save = async () => {
    setBusy('save')
    try { await call('POST', '/api/me/profile', { display_name: name, area: area.trim() || null, ...(gender ? { gender } : {}) }); await qc.invalidateQueries({ queryKey: ['me'] }); void qc.invalidateQueries({ queryKey: ['state'] }); toast.show('Profile saved.') }
    catch (x) { toast.show(x instanceof Error ? x.message : 'Could not save.', 'error') } finally { setBusy(null) }
  }

  return (
    <section className="card rise-in overflow-hidden">
      <div className="relative h-24 bg-[radial-gradient(120%_120%_at_20%_0%,rgba(210,248,117,.28),transparent_60%),linear-gradient(135deg,#14321f,#0b1a12)]" />
      <div className="px-4 pb-4">
        <div className="-mt-12 flex items-end justify-between gap-3">
          <button type="button" onClick={() => file.current?.click()} className="group relative shrink-0 rounded-full ring-4 ring-surf" aria-label="Change your photo">
            <Avatar name={p.display_name} photo={p.photo_key} size={92} />
            <span className="absolute bottom-0 right-0 flex size-8 items-center justify-center rounded-full bg-lime text-on-lime shadow-lg transition group-hover:scale-110">{busy === 'photo' ? <span className="size-3 animate-spin rounded-full border-2 border-on-lime border-t-transparent" /> : <Camera size={16} aria-hidden />}</span>
          </button>
          {p.photo_key && <button type="button" onClick={removePhoto} className="flex min-h-11 items-center gap-1 text-xs text-mute hover:text-err"><Trash2 size={14} aria-hidden />Remove photo</button>}
        </div>
        <div className="mt-3 min-w-0">
          <h1 className="display break-words text-[1.875rem] leading-tight">{p.display_name}</h1>
          <p className="text-sm text-mute">@{p.username}{p.area && <> · <MapPin size={12} aria-hidden className="inline align-[-1px]" /> {p.area}</>}</p>
        </div>
        <input ref={file} type="file" accept="image/*" className="hidden" onChange={e => void photo(e.target.files?.[0] ?? null)} />

        <div className="mt-5 space-y-4">
          <Field label="Name"><Input value={name} onChange={e => setName(e.target.value)} maxLength={40} /></Field>
          <Field label="Area" hint="City or area, like Makati or BGC. Optional."><Input value={area} onChange={e => setArea(e.target.value)} maxLength={80} placeholder="Your city or area" /></Field>
          <Field label="Gender" hint={gender ? "Used for mixed and men's or women's games." : "Pick one for mixed and men's or women's games. Until then you play in open games."}>
            <div className="grid grid-cols-2 gap-2">
              {GENDER_OPTIONS.map(o => (
                <button key={o.value} type="button" onClick={() => setGender(o.value)} aria-pressed={gender === o.value}
                  className={`min-h-11 rounded-[var(--radius-btn)] border px-2 text-sm font-medium transition ${gender === o.value ? 'border-lime bg-lime/10 text-lime' : 'border-line text-sub hover:text-ink'}`}>{o.label}</button>
              ))}
            </div>
          </Field>
          <p className="flex items-start gap-2 rounded-[var(--radius-btn)] bg-elev p-3 text-sm text-sub"><Trophy size={16} className="mt-0.5 shrink-0 text-lime" aria-hidden />Everyone starts as a Beginner. Your rating moves only when you play ranked games.</p>
          <p className="text-xs text-mute">Only clubs you join or ask to join see your area and gender. Your password is never shown to anyone.</p>
          <Button className="w-full" busy={busy === 'save'} disabled={!dirty || !name.trim()} onClick={save}><Check size={17} />Save profile</Button>
        </div>
      </div>
    </section>
  )
}

/** The player's place in each club they play in, and their average place across those clubs. */
function MyRanks() {
  const me = useMe()
  const placed = (me.data?.clubs ?? []).filter(c => c.status === 'approved' && c.place != null && c.rating != null)
  if (!placed.length) return null
  const avg = placed.reduce((a, c) => a + c.place!, 0) / placed.length
  const avgText = Number.isInteger(avg) ? ordinal(avg) : avg.toFixed(1)
  const best = Math.min(...placed.map(c => c.place!))
  // the highest star rank across clubs
  const bestStar = placed.map(c => c.star).filter(Boolean).sort((a, b) => b!.score - a!.score)[0] ?? null
  return (
    <section className="mt-6 rise-in-2" aria-label="My ranks">
      <h2 className="display mb-2 text-2xl">My ranks</h2>
      <div className="ranks-hero card relative overflow-hidden p-4">
        <div className="flex items-end gap-4">
          <div>
            <div className="text-[0.6875rem] font-bold uppercase tracking-wider text-lime">{placed.length > 1 ? 'Average place' : 'Your place'}</div>
            <div className="display tnum text-[2.75rem] leading-none">{avgText}</div>
            <div className="mt-1 text-xs text-sub">{placed.length > 1 ? `Across ${placed.length} clubs · best is ${ordinal(best)}` : `in ${placed[0].name}`}</div>
          </div>
          <div className="ml-auto text-right">
            <div className="text-[0.6875rem] font-bold uppercase tracking-wider text-sub">{placed.length > 1 ? 'Best rank' : 'Rank'}</div>
            <div className="mt-1 flex justify-end"><RankTag rank={bestStar} size="lg" /></div>
          </div>
        </div>
      </div>
      <ul className="mt-2 space-y-2">
        {placed.map((c, i) => {
          const pct = c.field && c.field > 1 ? 1 - (c.place! - 1) / (c.field - 1) : 1
          const left = (c.min_games ?? 0) - (c.ranked_games ?? 0)
          return (
            <li key={c.club_id} className="rank-row card flex items-center gap-3 p-3" style={{ animationDelay: `${i * 70}ms` }}>
              <span className={`display tnum flex size-12 shrink-0 items-center justify-center rounded-full text-[1.125rem] ${c.place === 1 ? 'bg-lime text-on-lime' : 'bg-elev text-ink'}`}>{ordinal(c.place!)}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5"><span className="truncate font-semibold">{c.name}</span>{left > 0 && <span className="shrink-0 rounded-full border border-warn/40 bg-warn-bg px-1.5 text-[0.625rem] font-semibold text-warn">{c.ranked_games ?? 0} {(c.ranked_games ?? 0) === 1 ? 'game' : 'games'} played</span>}</div>
                <div className="text-xs text-sub">{ordinal(c.place!)} of {c.field} · {c.ranked_games} ranked {c.ranked_games === 1 ? 'game' : 'games'}</div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-elev"><div className="rank-bar h-full rounded-full bg-lime" style={{ width: `${Math.max(6, Math.round(pct * 100))}%` }} /></div>
              </div>
              <div className="text-right"><RankTag rank={c.star} size="md" /></div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function MyClubs() {
  const me = useMe()
  const { call, member } = useMember()
  const { adopt } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const qc = useQueryClient()
  const clubs = me.data?.clubs ?? []
  // a club asked "Is this you?" for a player it added by hand
  const answer = async (slug: string, accept: boolean) => {
    setBusy(slug)
    try {
      await call('POST', `/api/clubs/${slug}/link`, { accept })
      toast.show(accept ? 'Linked. Your games and rank in this club are now yours.' : 'Got it. The club will not link you.')
      await qc.invalidateQueries({ queryKey: ['me'] })
    } catch (x) { toast.show(x instanceof Error ? x.message : 'Could not answer.', 'error') } finally { setBusy(null) }
  }
  const open = async (slug: string) => {
    setBusy(slug)
    try {
      const a = await call<ClubAuthReply>('POST', `/api/clubs/${slug}/enter`, {})
      adopt({ ...a, backend: member?.backend ?? 'cloud' })
      nav('/play')
    } catch (x) { toast.show(x instanceof Error ? x.message : 'Could not open the club.', 'error') } finally { setBusy(null) }
  }
  return (
    <section className="mt-6 rise-in-2">
      <div className="mb-2 flex items-center justify-between"><h2 className="display text-2xl">My clubs</h2><Link to="/find" className="flex items-center gap-1 text-sm text-lime"><Search size={15} aria-hidden />Find clubs</Link></div>
      {!clubs.length ? <Empty title="No clubs yet" body="Find a club near you and ask to join, or scan the check-in code at the courts."><Link to="/find"><Button><Search size={16} />Find clubs</Button></Link></Empty> : (
        <ul className="space-y-2">
          {clubs.map(c => c.status === 'pending' && c.invited_at ? (
            <li key={c.club_id} className="card border-lime/40 p-3">
              <div className="font-semibold">{c.name} added you as {c.invite_name ?? 'a player'}</div>
              <p className="mt-0.5 text-sm text-sub">Is this you? Saying yes joins the club and links that player's games and rank to your account.</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" busy={busy === c.slug} onClick={() => answer(c.slug, true)}><Check size={15} />Yes, that's me</Button>
                <Button size="sm" variant="ghost" disabled={busy === c.slug} onClick={() => answer(c.slug, false)}>No</Button>
              </div>
            </li>
          ) : (
            <li key={c.club_id} className="card flex items-center gap-3 p-3">
              <Link to={`/c/${c.slug}`} className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><span className="truncate font-semibold">{c.name}</span>{c.status === 'approved' && c.role && <RoleBadge role={c.role} size="xs" />}
                  {c.live_title && <span className="flex items-center gap-1 rounded-[4px] bg-lime/10 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-lime"><span className="live-dot size-1.5 rounded-full bg-lime" />Live</span>}</div>
                {c.streak && <div className="mt-1 flex flex-wrap items-center gap-2 text-sm"><StreakChip s={c.streak} /></div>}
                <div className="mt-0.5 truncate text-xs text-mute">
                  {c.status === 'pending' ? 'Waiting for the club to say yes' : c.queue_state ? `You are ${c.queue_state === 'waiting' ? 'in the queue' : c.queue_state === 'playing' ? 'on court' : c.queue_state === 'reserved' ? 'called to a court' : c.queue_state === 'resting' ? 'resting' : 'checked out'}` : c.area ?? 'Member'}
                </div>
              </Link>
              {c.board && <Link to={`/c/${c.slug}/board`} aria-label={`Live board for ${c.name}`} title="Live board" className="flex size-10 items-center justify-center rounded-full text-sub hover:bg-ink/5 hover:text-ink"><Monitor size={19} aria-hidden /></Link>}
              {c.status === 'approved' && <Button size="sm" busy={busy === c.slug} onClick={() => open(c.slug)}>Open</Button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Games the player put their name down for, with where they stand: waitlisted until the organizer confirms. */
function MySignups({ list }: { list: MySignup[] }) {
  return (
    <section className="mt-6 rise-in-3">
      <h2 className="display mb-2 text-2xl">My sign-ups</h2>
      <ul className="space-y-2">
        {list.map(x => (
          <li key={x.event_key}>
            <Link to={`/e/${x.event_key}`} className={`card flex items-center gap-3 p-3.5 transition hover:bg-elev ${x.status === 'confirmed' ? 'border-lime/60' : 'border-gold/40'}`}>
              <div className="flex size-12 shrink-0 flex-col items-center justify-center rounded-[var(--radius-card)] bg-elev leading-none">
                <span className="text-[0.625rem] font-bold uppercase text-lime">{new Intl.DateTimeFormat(undefined, { month: 'short' }).format(x.scheduled_at)}</span>
                <span className="mt-0.5 text-xl font-bold">{new Date(x.scheduled_at).getDate()}</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{x.title}</div>
                <div className="truncate text-sm text-sub">{gameTime(x.scheduled_at)} · {x.club_name}</div>
                <div className={`mt-0.5 text-sm font-semibold ${x.status === 'confirmed' ? 'text-lime' : 'text-gold'}`}>{x.status === 'confirmed' ? 'Confirmed' : x.fee ? `Waitlisted · pay ${peso(x.fee)}${x.guests ? ' each' : ''}` : 'Waitlisted'}{x.guests ? ` · +${x.guests}` : ''}</div>
              </div>
              <ChevronRight size={18} className="shrink-0 text-mute" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Upcoming({ games, compact, highlight }: { games: MyGame[]; compact?: boolean; highlight?: string | null }) {
  const { call } = useMember()
  const qc = useQueryClient()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const rsvp = async (g: MyGame) => {
    setBusy(g.id)
    try {
      await call('POST', `/api/clubs/${g.slug}/rsvp`, { session_id: g.id, going: !g.i_am_going })
      await Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['club'] }), qc.invalidateQueries({ queryKey: ['state'] })])
      toast.show(g.i_am_going ? 'Okay, you are not going.' : 'See you there.')
    } catch (x) { toast.show(x instanceof Error ? x.message : 'Could not save.', 'error') } finally { setBusy(null) }
  }
  return (
    <section className={compact ? 'mt-5' : 'mt-6 rise-in-3'}>
      <h2 className="display mb-2 text-2xl">Upcoming games</h2>
      {!games.length ? <p className="card p-4 text-base text-sub">No games on the calendar yet. When the club adds one, it shows here.</p> : (
        <ul className="space-y-3">
          {games.map(g => {
            const full = !!g.capacity && g.going_count >= g.capacity && !g.i_am_going
            const left = g.capacity ? Math.max(0, g.capacity - g.going_count) : null
            return (
              <li key={g.id} id={`game-${g.id}`} className={`card p-4 ${g.i_am_going ? 'border-lime/60' : ''} ${highlight === g.id ? 'ring-2 ring-lime' : ''}`}>
                <div className="flex items-start gap-3">
                  <div className="flex size-14 shrink-0 flex-col items-center justify-center rounded-[var(--radius-card)] bg-elev text-center leading-none">
                    <span className="text-xs font-bold uppercase text-lime">{new Intl.DateTimeFormat(undefined, { month: 'short' }).format(g.scheduled_at)}</span>
                    <span className="mt-0.5 text-2xl font-bold">{new Date(g.scheduled_at).getDate()}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-lg font-semibold leading-snug">{g.title}</div>
                    <div className="mt-1 flex items-start gap-1.5 text-base text-sub"><Calendar size={17} aria-hidden className="mt-1 shrink-0" />{gameTime(g.scheduled_at)}{g.planned_end ? ` to ${endTime(g.planned_end)}` : ''}</div>
                    {g.location && <div className="flex items-start gap-1.5 text-base text-sub"><MapPin size={17} aria-hidden className="mt-1 shrink-0" />{g.location}</div>}
                    {!compact && <div className="text-sm text-mute">{g.club_name}</div>}
                    <div className="mt-1 text-sm text-mute">{g.going_count} going{left !== null ? ` · ${left} ${left === 1 ? 'spot' : 'spots'} left` : ''}</div>
                  </div>
                </div>
                {g.event_key ? (
                  <Link to={`/e/${g.event_key}`} className="mt-3 block"><Button size="lg" className="w-full text-lg">See details and sign up{g.fee ? ` · ${peso(g.fee)}` : ''}</Button></Link>
                ) : g.i_am_going ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <p className="flex flex-1 items-center gap-2 text-base font-semibold text-lime"><Check size={22} aria-hidden />You are going</p>
                    <Button variant="ghost" busy={busy === g.id} onClick={() => rsvp(g)}>I can't go</Button>
                  </div>
                ) : (
                  <Button size="lg" className="mt-3 w-full text-lg" busy={busy === g.id} disabled={full} onClick={() => rsvp(g)}>
                    {full ? 'This game is full' : <><Check size={20} />I'm going</>}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function AccountActions() {
  const { signOut, call } = useMember()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const change = async () => {
    setBusy(true)
    try { await call('POST', '/api/me/password', { current: cur, next }); toast.show('Password changed. Other devices were signed out.'); setOpen(false); setCur(''); setNext('') }
    catch (x) { toast.show(x instanceof Error ? x.message : 'Could not change the password.', 'error') } finally { setBusy(false) }
  }
  return (
    <section className="mt-8 grid grid-cols-2 gap-2">
      <Button variant="secondary" onClick={() => setOpen(true)}><KeyRound size={16} />Change password</Button>
      <Button variant="ghost" onClick={() => void signOut()}><LogOut size={16} />Sign out</Button>
      <DeleteAccount />
      <Sheet open={open} onClose={() => setOpen(false)} title="Change password" footer={<Button className="flex-1" busy={busy} disabled={next.length < 8 || !cur} onClick={change}>Save new password</Button>}>
        <div className="space-y-4">
          <Field label="Current password"><Input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" /></Field>
          <Field label="New password" hint="At least 8 characters."><Input type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" minLength={8} maxLength={128} /></Field>
        </div>
      </Sheet>
    </section>
  )
}

/** Deletes the player's own account after they type their password. */
function DeleteAccount() {
  const { call } = useMember()
  const qc = useQueryClient()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try {
      await call('POST', '/api/me/delete', { password: pw })
      qc.clear(); localStorage.removeItem('picklehub.member.v1'); localStorage.removeItem('picklehub.auth.v1')
      location.replace('/')
    } catch (x) { toast.show(x instanceof Error ? x.message : 'Could not delete the account.', 'error'); setBusy(false) }
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="col-span-2 mt-2 flex min-h-11 items-center justify-center gap-1.5 text-sm text-err/90 hover:text-err">
        <Trash2 size={15} aria-hidden />Delete my account
      </button>
      <Sheet open={open} onClose={() => { setOpen(false); setPw('') }} title="Delete your account?"
        footer={<Button variant="danger" className="flex-1" busy={busy} disabled={!pw} onClick={go}><Trash2 size={16} />Delete for good</Button>}>
        <div className="space-y-3 text-sm text-sub">
          <p>This can't be undone. Your profile, photo, area, password and club memberships are removed, and you are signed out everywhere.</p>
          <p>Scores from games you played stay in each club's history so your partners' and opponents' records stay right, but your name there changes to <span className="text-ink">Former player</span>.</p>
          <Field label="Type your password to confirm"><Input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" /></Field>
        </div>
      </Sheet>
    </>
  )
}

const PERKS = [
  { icon: Search, title: 'Join any club', body: 'Find clubs near you and ask to join.' },
  { icon: QrCode, title: 'QR check-in', body: 'Scan at the courts and you are in the queue.' },
  { icon: CalendarDays, title: 'Your games', body: 'See dates and times, and say you are coming.' },
  { icon: Trophy, title: 'Your rating', body: 'Every ranked game moves your rating.' },
]

/** What a player account gives, with the 3D court below it, for people who are not signed in. */
function PlayerPerks() {
  return (
    <div className="mt-6 space-y-4">
      <ul className="grid grid-cols-2 gap-2">
        {PERKS.map(({ icon: Icon, title, body }, i) => (
          <li key={title} className="card rise-in relative overflow-hidden p-3.5" style={{ animationDelay: `${120 + i * 70}ms` }}>
            <span aria-hidden className="pointer-events-none absolute -right-6 -top-6 size-20 rounded-full bg-lime/10 blur-xl" />
            <span className="flex size-9 items-center justify-center rounded-[var(--radius-card)] bg-lime/15 text-lime"><Icon size={18} aria-hidden /></span>
            <p className="mt-2.5 text-sm font-semibold">{title}</p>
            <p className="mt-0.5 text-xs text-mute">{body}</p>
          </li>
        ))}
      </ul>
      <div className="card rise-in-3 relative h-48 overflow-hidden">
        <CourtScene className="absolute inset-0" imgClass="object-[70%_center]" />
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-r from-bg via-bg/60 to-bg/0" />
        <div className="relative flex h-full flex-col justify-end p-4">
          <p className="eyebrow flex items-center gap-2"><span className="live-dot size-1.5 rounded-full bg-lime" />See you on court</p>
          <p className="display mt-1 text-[1.875rem] leading-none">Ready to play?</p>
          <p className="mt-1 max-w-[16rem] text-xs text-sub">Make your account, then scan the club's QR code at the courts.</p>
        </div>
      </div>
    </div>
  )
}
