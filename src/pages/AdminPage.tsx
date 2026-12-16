import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { MapPin, Pencil, RotateCcw, Search, ShieldCheck, UserMinus } from 'lucide-react'
import { can, useAuth, useClub, useOp } from '@/lib/session'
import type { ClubMember, PlayerRow } from '@/lib/model'
import { Avatar, Button, Input, Segmented, Sheet, Spinner } from '@/components/ui'
import { JoinRequests } from './players/JoinRequests'
import { ArchiveButton, EditPlayer } from './players/PlayersPage'
import { ClubCard, CodesCard, DirectoryCard } from './SettingsPage'

/** Club admin: one place for owners and admins to manage players, join requests and the club itself. */
export function AdminPage() {
  const { auth } = useAuth()
  const club = useClub()
  if (club.isLoading) return <Spinner />
  const s = club.data
  if (!s || !auth) return null
  if (!can(auth.role, 'admin')) return <Navigate to="/settings" replace />
  const active = s.players.filter(p => !p.archived_at)
  const stats = [
    { n: active.length, label: 'Players' },
    { n: s.members.length, label: 'With the app' },
    { n: s.join_requests.length, label: 'Want to join', hot: s.join_requests.length > 0 },
    { n: s.players.length - active.length, label: 'Archived' },
  ]
  return (
    <div>
      <div className="eyebrow flex items-center gap-1.5"><ShieldCheck size={13} aria-hidden />{s.club.name}</div>
      <h1 className="display text-[2.375rem]">Club admin</h1>
      <p className="text-sm text-sub">Signed in as {auth.label} ({auth.role}).</p>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map(x => (
          <div key={x.label} className="card px-3 py-2.5">
            <div className={`display tnum text-[1.75rem] leading-none ${x.hot ? 'text-lime' : ''}`}>{x.n}</div>
            <div className="mt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">{x.label}</div>
          </div>
        ))}
      </div>
      <JoinRequests s={s} />
      <AppMembers members={s.members} />
      <Roster players={s.players} />
      <h2 className="display mt-8 text-[1.5rem]">Club details</h2>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <ClubCard />
        <DirectoryCard />
        <CodesCard role={auth.role} />
      </div>
      <StartFresh players={active.length} />
    </div>
  )
}

/** After testing, put every rating back to the start and clear the games. Players and their photos stay. */
function StartFresh({ players }: { players: number }) {
  const { run, pending } = useOp()
  const [open, setOpen] = useState(false)
  return (
    <section className="card mt-8 p-4">
      <h2 className="display text-[1.25rem]">Start fresh</h2>
      <p className="mt-1 text-sm text-sub">Done testing? Put every rating back to where it started and clear all games.</p>
      <Button variant="danger" className="mt-3" onClick={() => setOpen(true)}><RotateCcw size={16} />Start fresh</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Start fresh?"
        footer={<>
          <Button variant="ghost" className="flex-1" onClick={() => setOpen(false)}>Keep everything</Button>
          <Button variant="danger" className="flex-1" busy={pending} onClick={async () => {
            if (await run('startFresh', { confirm: 'START FRESH' }, { success: 'Fresh start. Every rating is back to the start.' })) setOpen(false)
          }}><RotateCcw size={16} />Yes, start fresh</Button>
        </>}>
        <div className="space-y-3 text-sm">
          <div>
            <div className="font-semibold">This clears</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sub">
              <li>Every rating goes back to its starting number.</li>
              <li>All games, scores and history are removed.</li>
              <li>Games on court now stop, and those players go back to the queue.</li>
            </ul>
          </div>
          <div>
            <div className="font-semibold">This stays</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sub">
              <li>All {players} players, their photos and who is checked in.</li>
              <li>Members, announcements and club settings.</li>
            </ul>
          </div>
          <p className="rounded-lg bg-err/10 px-3 py-2 font-medium text-err">You can't undo this.</p>
        </div>
      </Sheet>
    </section>
  )
}

function AppMembers({ members }: { members: ClubMember[] }) {
  const { run, pending } = useOp()
  const [gone, setGone] = useState<ClubMember | null>(null)
  return (
    <section className="card mt-4 p-3">
      <h2 className="display px-1 text-[1.25rem]">Players with the app <span className="tnum text-lime">{members.length}</span></h2>
      <p className="px-1 text-xs text-sub">They joined with their own player account. Removing someone takes them out of the club and signs them out here. Their games stay in history.</p>
      {!members.length ? <p className="px-1 py-4 text-sm text-mute">Nobody has joined with the app yet. Turn on club search or show the check-in QR code at the courts.</p> : (
        <ul className="mt-2 divide-y divide-line">
          {members.map(m => (
            <li key={m.id} className="flex items-center gap-3 py-2.5">
              <Avatar name={m.display_name} photo={m.photo_key} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{m.display_name} <span className="text-xs text-mute">@{m.username}</span></div>
                {m.area && <div className="flex items-center gap-0.5 text-xs text-sub"><MapPin size={11} aria-hidden />{m.area}</div>}
              </div>
              {m.player_id && <Link to={`/players/${m.player_id}`} className="flex min-h-11 items-center px-2 text-sm text-sub hover:text-ink">View</Link>}
              <Button size="sm" variant="ghost" aria-label={`Remove ${m.display_name} from the club`} onClick={() => setGone(m)}><UserMinus size={15} /></Button>
            </li>
          ))}
        </ul>
      )}
      <Sheet open={!!gone} onClose={() => setGone(null)} title={`Remove ${gone?.display_name ?? ''}?`}
        footer={<Button variant="danger" className="flex-1" busy={pending} onClick={async () => { if (gone && await run('removeMember', { id: gone.id }, { success: `${gone.display_name} is out of the club.` })) setGone(null) }}><UserMinus size={16} />Remove from club</Button>}>
        <p className="text-sm text-sub">They can no longer check in or see the club's private pages. Their account stays theirs, and their past games stay in your history. They can ask to join again later.</p>
      </Sheet>
    </section>
  )
}

function Roster({ players }: { players: PlayerRow[] }) {
  const [q, setQ] = useState('')
  const [show, setShow] = useState<'active' | 'archived'>('active')
  const [edit, setEdit] = useState<PlayerRow | null>(null)
  const list = players.filter(p => (show === 'active' ? !p.archived_at : !!p.archived_at) && p.display_name.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <section className="card mt-4 p-3">
      <h2 className="display px-1 text-[1.25rem]">Roster</h2>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search players" aria-label="Search players" className="pl-9" />
        </div>
        <div className="sm:w-64"><Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]} /></div>
      </div>
      {!list.length ? <p className="px-1 py-4 text-sm text-mute">{q ? `Nobody named “${q}”.` : show === 'archived' ? 'Nobody archived.' : 'No players yet. Add them on the Players tab.'}</p> : (
        <ul className="mt-2 divide-y divide-line">
          {list.map(p => (
            <li key={p.id} className="flex items-center gap-2 py-2">
              <Avatar name={p.display_name} photo={p.photo_key} size={36} />
              <Link to={`/players/${p.id}`} className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium hover:text-lime">{p.display_name}</Link>
              <span className="tnum w-12 text-right text-sm text-sub">{p.current_rating}</span>
              <Button size="sm" variant="ghost" aria-label={`Edit ${p.display_name}`} onClick={() => setEdit(p)}><Pencil size={15} /></Button>
              <ArchiveButton player={p} />
            </li>
          ))}
        </ul>
      )}
      {edit && <EditPlayer player={edit} onClose={() => setEdit(null)} />}
    </section>
  )
}
