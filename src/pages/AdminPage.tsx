import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { ChevronRight, Combine, Crown, LogIn, MapPin, Pencil, RotateCcw, Search, ShieldCheck, UserMinus } from 'lucide-react'
import { useMe, useMember } from '@/lib/member'
import { can, useAuth, useClub, useOp } from '@/lib/session'
import type { ClubMember, PlayerRow } from '@/lib/model'
import { Avatar, Button, Input, Segmented, Select, Sheet, Spinner, Toggle } from '@/components/ui'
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
      <h1 className="display text-[1.75rem] leading-tight">Club admin</h1>
      <p className="text-sm text-sub">Signed in as {auth.label} ({auth.role}).</p>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map(x => (
          <div key={x.label} className="card px-3 py-2.5">
            <div className={`display tnum text-[1.75rem] leading-none ${x.hot ? 'text-lime' : ''}`}>{x.n}</div>
            <div className="mt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">{x.label}</div>
          </div>
        ))}
      </div>
      <SiteAdminLink owner={auth.role === 'owner'} />
      <JoinRequests s={s} />
      <AppMembers members={s.members} />
      <Roster players={s.players} />
      <MergeTwice players={active} members={s.members} />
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
  const s = useClub().data
  const [gone, setGone] = useState<ClubMember | null>(null)
  const [dropPlayer, setDropPlayer] = useState(true)
  const player = gone?.player_id ? s?.players.find(p => p.id === gone.player_id) : undefined
  const queued = gone?.player_id ? s?.live?.queue.find(q => q.player_id === gone.player_id && q.state !== 'left') : undefined
  const onCourt = queued?.state === 'playing' || queued?.state === 'reserved'
  const ask = (m: ClubMember) => { setDropPlayer(true); setGone(m) }
  const remove = async () => {
    if (!gone) return
    const off = dropPlayer && !!player
    if (await run('removeMember', { id: gone.id, remove_player: off }, { success: off ? `${gone.display_name} is out of the club and off the player list.` : `${gone.display_name} is out of the club.` })) setGone(null)
  }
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
                {m.signed_out ? <div className="text-xs font-medium text-warn">Signed out. Their code was turned off.</div>
                  : m.area && <div className="flex items-center gap-0.5 text-xs text-sub"><MapPin size={11} aria-hidden />{m.area}</div>}
              </div>
              {m.signed_out ? <Button size="sm" variant="secondary" busy={pending} onClick={() => run('restoreMember', { id: m.id }, { success: `@${m.username} can sign in again.` })}><LogIn size={15} />Let back in</Button>
                : m.player_id && <Link to={`/players/${m.player_id}`} className="flex min-h-11 items-center px-2 text-sm text-sub hover:text-ink">View</Link>}
              <Button size="sm" variant="ghost" aria-label={`Remove ${m.display_name} from the club`} onClick={() => ask(m)}><UserMinus size={15} /></Button>
            </li>
          ))}
        </ul>
      )}
      <Sheet open={!!gone} onClose={() => setGone(null)} title={`Remove @${gone?.username ?? ''}?`}
        footer={<><Button variant="ghost" className="flex-1" onClick={() => setGone(null)}>Keep</Button>
          <Button variant="danger" className="flex-1" busy={pending} disabled={dropPlayer && onCourt} onClick={remove}><UserMinus size={16} />Remove</Button></>}>
        <p className="text-sm text-sub">{gone?.display_name} (@{gone?.username}) can no longer check in or see the club's private pages. Their account stays theirs, and past games stay in your history.</p>
        {player && <div className="mt-3 rounded-lg border border-line px-3">
          <Toggle checked={dropPlayer} onChange={setDropPlayer} label={`Also take ${player.display_name} off the player list`}
            hint={queued ? (onCourt ? 'They are on court now. Finish that game first.' : 'They are checked in today, so this checks them out too.') : 'You can bring them back from Archived in the Roster.'} />
        </div>}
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

/** The site owner reaches Site admin from here too. A club owner on a device with no account signed in sees the way in. */
function SiteAdminLink({ owner }: { owner: boolean }) {
  const { member } = useMember()
  const me = useMe()
  if (!(me.data?.site_admin || (owner && !member))) return null
  return (
    <Link to="/site" className="card mt-4 flex items-center gap-3 border-lime/40 p-3.5 transition hover:border-lime">
      <span className="flex size-10 items-center justify-center rounded-[var(--radius-card)] bg-lime/15 text-lime"><Crown size={20} aria-hidden /></span>
      <span className="min-w-0 flex-1"><span className="block font-semibold">Site admin</span><span className="block text-sm text-sub">{me.data?.site_admin ? 'Every club and account on PickleHub' : 'For the site owner. Sign in with your account to open it.'}</span></span>
      <ChevronRight size={18} className="text-mute" aria-hidden />
    </Link>
  )
}

const norm = (n: string) => n.trim().toLowerCase().replace(/\s+/g, ' ')

/** One person in the roster twice: move the games onto one entry and keep one app account. */
function MergeTwice({ players, members }: { players: PlayerRow[]; members: ClubMember[] }) {
  const { run, pending } = useOp()
  const [open, setOpen] = useState(false)
  const [pair, setPair] = useState<[string, string]>(['', ''])
  const [keep, setKeep] = useState('')
  const [account, setAccount] = useState('')
  const twins = (() => {
    const seen = new Map<string, PlayerRow>()
    for (const p of players) {
      const k = norm(p.display_name), o = seen.get(k)
      if (o) return [o, p] as const
      seen.set(k, p)
    }
    return null
  })()
  const byId = new Map(players.map(p => [p.id, p]))
  const accountOf = (id: string) => members.find(m => m.player_id === id)
  const choose = (a: string, b: string) => {
    setPair([a, b])
    const pa = byId.get(a), pb = byId.get(b)
    const best = pa && pb && a !== b ? (pb.ranked_games > pa.ranked_games ? pb : pa) : undefined
    setKeep(best?.id ?? '')
    setAccount('')
  }
  const start = (a = '', b = '') => { choose(a, b); setOpen(true) }
  const [a, b] = pair.map(id => byId.get(id))
  const both = a && b && a.id !== b.id ? [a, b] : null
  const drop = keep ? both?.find(p => p.id !== keep) : undefined
  const accts = both ? both.map(p => accountOf(p.id)).filter((m): m is ClubMember => !!m) : []
  const stay = account || (keep ? accountOf(keep)?.id : '') || accts[0]?.id || ''
  const save = async () => {
    if (!both || !keep || !drop) return
    const ok = await run('mergePlayers', { keep, remove: drop.id, account: stay || undefined }, { success: `${byId.get(keep)?.display_name} is one entry now. All games kept.` })
    if (ok) setOpen(false)
  }
  return (
    <section className="card mt-4 p-3">
      <h2 className="display px-1 text-[1.25rem]">Same person twice?</h2>
      <p className="px-1 text-xs text-sub">Join two entries into one. Every game moves to the entry you keep, so nothing is lost.</p>
      {twins && (
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-lime/10 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">There are two entries named <b>{twins[0].display_name}</b>.</span>
          <Button size="sm" onClick={() => start(twins[0].id, twins[1].id)}><Combine size={15} />Look</Button>
        </div>
      )}
      <Button size="sm" variant="secondary" className="mt-2" onClick={() => start()}><Combine size={15} />Join two entries</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Join two entries"
        footer={<>
          <Button variant="ghost" className="flex-1" onClick={() => setOpen(false)}>Cancel</Button>
          <Button className="flex-1" busy={pending} disabled={!both || !keep} onClick={save}><Combine size={16} />Join them</Button>
        </>}>
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-2">
            {[0, 1].map(i => (
              <label key={i}><span className="text-xs text-sub">Entry {i + 1}</span>
                <Select value={pair[i]} onChange={e => { const n: [string, string] = [...pair]; n[i] = e.target.value; choose(n[0], n[1]) }}>
                  <option value="">Choose…</option>
                  {players.map(p => <option key={p.id} value={p.id}>{p.display_name} · {p.current_rating}</option>)}
                </Select>
              </label>
            ))}
          </div>
          {both && <>
            <div className="font-semibold">Which entry stays?</div>
            <div className="grid gap-2">
              {both.map(p => {
                const m = accountOf(p.id)
                return (
                  <button key={p.id} type="button" onClick={() => setKeep(p.id)} aria-pressed={keep === p.id}
                    className={`flex items-center gap-3 rounded-lg border p-2.5 text-left ${keep === p.id ? 'border-lime bg-lime/10' : 'border-line'}`}>
                    <Avatar name={p.display_name} photo={p.photo_key} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{p.display_name}</span>
                      <span className="block text-xs text-sub">{p.ranked_games} games · rating {p.current_rating}{m ? ` · @${m.username}` : ' · no app account'}</span>
                    </span>
                    {keep === p.id && <span className="rounded-[4px] bg-lime px-2 py-0.5 text-xs font-bold text-on-lime">Keep</span>}
                  </button>
                )
              })}
            </div>
            {accts.length > 1 && <>
              <div className="font-semibold">Which app account stays?</div>
              <Segmented label="App account" value={stay} onChange={setAccount} options={accts.map(m => ({ value: m.id, label: `@${m.username}` }))} />
              <p className="text-xs text-sub">The other account leaves this club and is signed out here. It can ask to join again later.</p>
            </>}
            {drop && <p className="rounded-lg bg-elev px-3 py-2 text-sub">{drop.display_name}'s {drop.ranked_games} games move to the entry you keep. The other entry is archived. The rating stays as the kept entry has it, and changes after its next game.</p>}
          </>}
        </div>
      </Sheet>
    </section>
  )
}
