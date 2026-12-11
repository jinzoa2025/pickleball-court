import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, MapPin, Monitor, UserPlus } from 'lucide-react'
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
  upcoming: Omit<MyGame, 'slug' | 'club_id' | 'club_name'>[]
}

export function ClubPage() {
  const { slug = '' } = useParams()
  const { member, call } = useMember()
  const { adopt } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<'join' | 'open' | null>(null)
  const q = useQuery({ queryKey: ['club', slug, member?.token], queryFn: () => call<ClubInfo>('GET', `/api/clubs/${encodeURIComponent(slug)}`), retry: 1 })
  if (q.isLoading) return <AccountShell><Spinner /></AccountShell>
  if (!q.data) return <AccountShell><Empty title="Club not found" body="Check the link, or search for the club." ><Link to="/find"><Button>Find clubs</Button></Link></Empty></AccountShell>
  const c = q.data
  const join = async () => {
    setBusy('join')
    try {
      const r = await call<{ status: string }>('POST', `/api/clubs/${slug}/join`, { message: msg.trim() || undefined })
      await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: ['me'] })])
      toast.show(r.status === 'approved' ? `Welcome to ${c.name}.` : 'Request sent. The club will answer soon.')
    } catch (x) { toast.show(x instanceof Error ? x.message : 'Could not send the request.', 'error') } finally { setBusy(null) }
  }
  const open = async () => {
    setBusy('open')
    try { adopt({ ...await call<ClubAuthReply>('POST', `/api/clubs/${slug}/enter`, {}), backend: member?.backend ?? 'cloud' }); nav('/play') }
    catch (x) { toast.show(x instanceof Error ? x.message : 'Could not open the club.', 'error') } finally { setBusy(null) }
  }
  const games: MyGame[] = c.upcoming.map(g => ({ ...g, slug: c.slug, club_id: '', club_name: c.name }))
  return (
    <AccountShell>
      <section className="card rise-in overflow-hidden">
        <div className="relative h-28 bg-[linear-gradient(135deg,#1d5a8f_0%,#2a7a3f_60%,#0d1813_100%)]">
          <div className="absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_46%,rgba(255,255,255,.5)_46%_47%,transparent_47%_100%)] opacity-40" />
          {c.live && <span className="absolute right-3 top-3 flex items-center gap-1.5 rounded-[4px] bg-bg/80 px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-lime"><span className="live-dot size-1.5 rounded-full bg-lime" />Playing now</span>}
        </div>
        <div className="p-4">
          <h1 className="display text-[38px] leading-none">{c.name}</h1>
          {c.area && <p className="mt-2 flex items-center gap-1.5 text-sm text-sub"><MapPin size={15} aria-hidden />{c.area}</p>}
          {c.about && <p className="mt-3 whitespace-pre-line text-sm text-sub">{c.about}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {c.board && <Link to={`/c/${c.slug}/board`}><Button variant="secondary" size="sm"><Monitor size={15} />Live board</Button></Link>}
          </div>
        </div>
      </section>

      <section className="mt-5 rise-in-2">
        {!member ? <AccountForm intro={`Sign in or make a player account to join ${c.name}.`} />
          : c.my_status === 'approved' ? (
            <div className="card flex items-center gap-3 p-4"><div className="flex-1"><p className="font-semibold">You are a member</p><p className="text-sm text-sub">Open the club to see the queue, courts and rankings.</p></div><Button busy={busy === 'open'} onClick={open}>Open club</Button></div>
          ) : c.my_status === 'pending' ? (
            <div className="card flex items-center gap-3 p-4"><Clock size={20} className="text-lime" aria-hidden /><p className="text-sm text-sub">You asked to join. The club will answer soon. You can also scan the check-in code at the courts to join on the day.</p></div>
          ) : (
            <div className="card space-y-3 p-4">
              <p className="text-sm text-sub">{c.join_policy === 'open' ? 'This club is open. You join right away.' : 'The club organizer says yes to new players.'} The club sees your name, photo, area, gender and level.</p>
              {c.join_policy !== 'open' && <Field label="Message to the club" hint="Optional."><Input value={msg} onChange={e => setMsg(e.target.value)} maxLength={300} placeholder="Hi! I play on weekends." /></Field>}
              <Button className="w-full" busy={busy === 'join'} onClick={join}><UserPlus size={17} />{c.join_policy === 'open' ? 'Join club' : 'Ask to join'}</Button>
            </div>
          )}
      </section>

      {(c.listed || c.my_status === 'approved') && (c.my_status === 'approved' ? <Upcoming games={games} compact /> : games.length > 0 && (
        <section className="mt-5">
          <h2 className="display mb-2 text-2xl">Upcoming games</h2>
          <ul className="space-y-2">{games.map(g => <li key={g.id} className="card p-3"><div className="font-semibold">{g.title}</div><div className="text-xs text-mute">{new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(g.scheduled_at)}{g.location ? ` · ${g.location}` : ''} · {g.going_count} going</div></li>)}</ul>
          <p className="mt-2 text-xs text-mute">Join the club to say you are coming.</p>
        </section>
      ))}
    </AccountShell>
  )
}
