import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Archive, ArrowLeft, ImageOff, ClipboardList, Link2, Pencil, RotateCcw, Search, SlidersHorizontal, Unlink, UserPlus } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { divisionOf } from '@/domain/elo'
import { bestPartners, playerStats, ratingSeries, toughest } from '@/domain/stats'
import { FORMAT_LABEL } from '@/domain/types'
import { can, useAuth, useClub, useOp, useResults } from '@/lib/session'
import { toHistory, toResults, type ClubMember, type LinkInvite, type PlayerRow } from '@/lib/model'
import { genderLabel, pct, shortName, signed, when } from '@/lib/format'
import { Avatar, Button, Empty, RankProgress, RankTag, Field, Input, Segmented, Sheet, Spinner, Stat } from '@/components/ui'
import { AddPlayerSheet } from './AddPlayerSheet'
import { useToast } from '@/components/Toast'
import { PasteListSheet } from './PasteListSheet'
import { JoinRequests } from './JoinRequests'
import { asset } from '@/lib/format'
import { KudosCard } from '@/components/Kudos'

export function PlayersPage() {
  const { auth } = useAuth()
  const club = useClub()
  const [q, setQ] = useState('')
  const [show, setShow] = useState<'active' | 'archived'>('active')
  const [add, setAdd] = useState(false)
  const [paste, setPaste] = useState(false)
  if (club.isLoading) return <Spinner />
  const s = club.data
  if (!s) return null
  const minGames = s.settings.min_rank_games
  const list = s.players.filter(p => (show === 'active' ? !p.archived_at : !!p.archived_at) && p.display_name.toLowerCase().includes(q.trim().toLowerCase()))
  const scorer = can(auth?.role, 'scorer')
  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <div><div className="eyebrow">Roster</div><h1 className="display text-[1.75rem] leading-tight">Players <span className="tnum text-lime">{s.players.filter(p => !p.archived_at).length}</span></h1></div>
        <div className="flex gap-2">
          {can(auth?.role, 'admin') && <Button variant="secondary" onClick={() => setPaste(true)}><ClipboardList size={18} />Paste a list</Button>}
          {scorer && <Button onClick={() => setAdd(true)}><UserPlus size={18} />Add</Button>}
        </div>
      </div>
      {can(auth?.role, 'admin') && <JoinRequests s={s} />}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search players" aria-label="Search players" className="pl-9" />
        </div>
        <div className="sm:w-64"><Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]} /></div>
      </div>
      {list.length === 0 ? (
        <div className="mt-5"><Empty title={q ? 'No match' : show === 'archived' ? 'Nobody archived' : 'No players yet'} body={q ? `Nobody named “${q}”.` : 'Add players once. They keep their rating and history from night to night.'}>
          {scorer && !q && show === 'active' && <Button onClick={() => setAdd(true)}><UserPlus size={18} />Add a player</Button>}
        </Empty></div>
      ) : (
        <ul className="card mt-4 divide-y divide-line">
          {list.map(p => (
            <li key={p.id}>
              <Link to={`/players/${p.id}`} className="flex min-h-[60px] items-center gap-3 px-3 py-2 hover:bg-ink/[.04]">
                <Avatar name={p.display_name} photo={p.photo_key} size={38} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 break-words text-[0.9375rem] font-medium leading-tight">{p.display_name}{p.has_account && <span title="Has a player account" className="rounded-[4px] bg-lime/10 px-1 text-[0.625rem] font-bold uppercase text-lime">App</span>}</div>
                  <div className="tnum text-xs text-sub">{p.ranked_wins}–{p.ranked_games - p.ranked_wins} ranked · {p.ranked_games < minGames ? `${minGames - p.ranked_games} to ranking` : `${pct(p.ranked_games ? (p.ranked_wins / p.ranked_games) * 100 : null)} wins`}</div>
                </div>
                <div className="text-right">
                  <RankTag rank={p.star} size="md" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <AddPlayerSheet open={add} onClose={() => setAdd(false)} onAdded={() => setAdd(false)} />
      {can(auth?.role, 'admin') && <PasteListSheet open={paste} onClose={() => setPaste(false)} players={s.players} />}
    </div>
  )
}

export function PlayerProfile() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const { auth } = useAuth()
  const club = useClub()
  const res = useResults()
  const [edit, setEdit] = useState(false)
  const [adjust, setAdjust] = useState(false)
  const s = club.data
  const p = s?.players.find(x => x.id === id)
  const results = useMemo(() => (res.data ? toResults(res.data) : []), [res.data])
  const stats = useMemo(() => playerStats(id, results), [id, results])
  const series = useMemo(() => (res.data ? ratingSeries(toHistory(res.data), id) : []), [res.data, id])
  if (club.isLoading) return <Spinner />
  if (!s || !p) return <Empty title="Player not found"><Button onClick={() => nav('/players')}>Back to players</Button></Empty>
  const byId = new Map(s.players.map(x => [x.id, x]))
  const name = (pid: string) => byId.get(pid)?.display_name ?? 'Former player'
  const provisional = p.ranked_games < s.settings.min_rank_games
  const admin = can(auth?.role, 'admin')
  const chart = series.map((x, i) => ({ i, rating: x.rating, at: Date.parse(x.at) }))

  return (
    <div>
      <Link to="/players" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm text-sub hover:text-ink"><ArrowLeft size={17} />Players</Link>
      <section className="card relative mt-1 overflow-hidden p-4 lg:p-6">
        <img src={asset('images/paddle.webp')} alt="" className="pointer-events-none absolute -right-16 -top-10 h-56 w-56 rotate-12 opacity-20" />
        <div className="relative flex items-center gap-4">
          <Avatar name={p.display_name} photo={p.photo_key} size={64} />
          <div className="min-w-0 flex-1">
            <h1 className="display truncate text-[2rem]">{p.display_name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-sub">
              <RankTag rank={p.star} size="md" center />
              <span>{genderLabel[p.gender]}</span>
              {p.archived_at && <span className="text-warn">Archived</span>}
            </div>
          </div>
        </div>
        <RankProgress rank={p.star} />
        {provisional && <p className="relative mt-3 text-xs text-mute">New player: {p.ranked_games} of {s.settings.min_rank_games} ranked games played so far.</p>}
        {admin && (
          <div className="relative mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => setEdit(true)}><Pencil size={15} />Edit</Button>
            <Button size="sm" variant="secondary" onClick={() => setAdjust(true)}><SlidersHorizontal size={15} />Adjust rating</Button>
            <ArchiveButton player={p} />
            {p.photo_key && <RemovePhotoButton player={p} />}
          </div>
        )}
        {admin && !p.archived_at && <AccountLink player={p} member={s.members.find(m => m.player_id === p.id) ?? null} invite={s.link_invites?.find(x => x.player_id === p.id) ?? null} />}
      </section>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Wins–losses" value={`${stats.wins}–${stats.losses}`} />
        <Stat label="Ranked win rate" value={pct(stats.ranked_win_rate)} accent />
        <Stat label="Point diff" value={signed(stats.point_diff)} />
        <Stat label="Streak" value={stats.current_streak ? `${stats.current_streak.kind}${stats.current_streak.n}` : '—'} />
      </div>

      <KudosCard playerId={p.id} name={p.display_name} />

      {res.isLoading ? <Spinner /> : (
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          {admin ? <section className="card p-3" aria-label="Rating over time">
            <h2 className="display mb-2 px-1 text-[1.125rem]">Rating <span className="text-xs font-medium normal-case tracking-normal text-mute">admins only · now {p.current_rating}</span></h2>
            {chart.length > 1 ? (
              <div className="h-56">
                <ResponsiveContainer>
                  <LineChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                    <CartesianGrid stroke="#22392C" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="i" type="number" domain={['dataMin', 'dataMax']} allowDecimals={false} tickFormatter={v => (v === 0 ? 'Start' : `G${v}`)} stroke="#6F8577" fontSize={11} tickLine={false} />
                    <YAxis domain={['dataMin - 20', 'dataMax + 20']} stroke="#6F8577" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={{ background: '#14241C', border: '1px solid #22392C', borderRadius: 6, color: '#EDF5EF' }} labelFormatter={v => { const x = chart[Number(v)]; return x ? `${Number(v) === 0 ? 'Start' : `Game ${v}`} · ${when(x.at, s.club.timezone)}` : '' }} formatter={v => [v, 'Rating']} />
                    <Line type="linear" dataKey="rating" stroke="#D2F875" strokeWidth={2.4} dot={false} activeDot={{ r: 4 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="px-1 py-10 text-center text-sm text-sub">The line starts after the first ranked game.</p>}
          </section> : <div />}
          <section aria-label="Partners and opponents" className="space-y-3">
            <MiniTable title="Best partners" note="Won–lost together" rows={bestPartners(stats.partners).map(x => ({ name: name(x.id), rec: `${x.wins}–${x.losses}` }))} />
            <MiniTable title="Toughest opponents" note={`${p.display_name.split(' ')[0]}'s won–lost against them`} rows={toughest(stats.opponents).map(x => ({ name: name(x.id), rec: `${x.wins}–${x.losses}` }))} />
          </section>
        </div>
      )}

      <h2 className="display mb-2.5 mt-6 text-[1.25rem]">Recent games</h2>
      {stats.recent.length ? (
        <ul className="card divide-y divide-line">
          {stats.recent.map(r => {
            const mine = r.team === 'A' ? r.match.score_a : r.match.score_b, theirs = r.team === 'A' ? r.match.score_b : r.match.score_a
            return (
              <li key={r.match.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className={`display w-7 text-center text-[1.25rem] ${r.won ? 'text-lime' : 'text-err'}`}>{r.won ? 'W' : 'L'}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">with {r.partner.map(x => shortName(name(x))).join(', ')} <span className="text-sub">vs {r.opp.map(x => shortName(name(x))).join(' & ')}</span></div>
                  <div className="text-xs text-mute">{when(Date.parse(r.match.ended_at!), s.club.timezone)} · {FORMAT_LABEL[r.match.format]}{r.match.ranked ? '' : ' · casual'}</div>
                </div>
                <span className="display tnum text-[1.25rem]">{mine}–{theirs}</span>
                {r.delta != null && r.match.ranked && <span className={`tnum w-10 text-right text-sm font-semibold ${r.delta >= 0 ? 'text-lime' : 'text-err'}`}>{signed(r.delta)}</span>}
              </li>
            )
          })}
        </ul>
      ) : <Empty title="No games yet" body="Games show up here once they are saved." />}

      {edit && <EditPlayer player={p} onClose={() => setEdit(false)} />}
      {adjust && <AdjustRating player={p} onClose={() => setAdjust(false)} />}
    </div>
  )
}

function MiniTable({ title, note, rows }: { title: string; note?: string; rows: { name: string; rec: string }[] }) {
  return (
    <div className="card p-3">
      <h3 className="text-[0.8125rem] font-semibold uppercase tracking-wider text-sub">{title}</h3>
      {note && <p className="mb-1 text-xs text-mute">{note}</p>}
      {rows.length ? rows.map(r => (
        <div key={r.name} className="flex items-center justify-between py-1.5 text-sm"><span className="truncate">{r.name}</span><span className="tnum text-sub">{r.rec}</span></div>
      )) : <p className="py-2 text-sm text-mute">Nothing yet.</p>}
    </div>
  )
}

function RemovePhotoButton({ player }: { player: PlayerRow }) {
  const { run, pending } = useOp()
  return (
    <Button size="sm" variant="ghost" busy={pending} onClick={() => { if (confirm(`Remove ${player.display_name}'s photo? They can add a new one later.`)) run('removePlayerPhoto', { id: player.id }, { success: 'Photo removed.' }) }}>
      <ImageOff size={15} />Remove photo
    </Button>
  )
}

export function ArchiveButton({ player, compact }: { player: PlayerRow; compact?: boolean }) {
  const { run, pending } = useOp()
  const s = useClub().data
  const [open, setOpen] = useState(false)
  const archived = !!player.archived_at
  const queued = s?.live?.queue.find(q => q.player_id === player.id && q.state !== 'left')
  const onCourt = queued?.state === 'playing' || queued?.state === 'reserved'
  const account = s?.members.find(m => m.player_id === player.id)
  if (archived) return (
    <Button size="sm" variant="ghost" busy={pending} className={compact ? 'size-11 px-0!' : ''} aria-label={`Restore ${player.display_name}`} title="Restore" onClick={() => run('archivePlayer', { id: player.id, archived: false }, { success: 'Player restored.' })}><RotateCcw size={15} />{!compact && 'Restore'}</Button>
  )
  return (
    <>
      <Button size="sm" variant="ghost" className={compact ? 'size-11 px-0!' : ''} aria-label={`Remove ${player.display_name} from the list`} title="Remove" onClick={() => setOpen(true)}><Archive size={15} />{!compact && 'Remove'}</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Remove ${player.display_name}?`}
        footer={<><Button variant="ghost" className="flex-1" onClick={() => setOpen(false)}>Keep</Button>
          <Button variant="danger" className="flex-1" busy={pending} disabled={onCourt} onClick={async () => {
            if (await run('archivePlayer', { id: player.id, archived: true }, { success: `${player.display_name} is off the player list. Their games stay in history.` })) setOpen(false)
          }}><Archive size={16} />Remove</Button></>}>
        <ul className="space-y-2 text-sm text-sub">
          <li>{player.display_name} leaves the player list and the draw.</li>
          {queued && <li className={onCourt ? 'font-medium text-err' : ''}>{onCourt ? 'They are on court now. Finish or cancel that game first.' : 'They are checked in today, so this checks them out too.'}</li>}
          {account && <li>Their app account @{account.username} leaves the club and is signed out.</li>}
          <li>Past games stay in history. You can bring them back from Archived in Admin, Roster.</li>
        </ul>
      </Sheet>
    </>
  )
}

export function EditPlayer({ player, onClose }: { player: PlayerRow; onClose: () => void }) {
  const { run, pending } = useOp()
  const [name, setName] = useState(player.display_name)
  const [gender, setGender] = useState(player.gender)
  const [email, setEmail] = useState(player.email ?? '')
  const [phone, setPhone] = useState(player.phone ?? '')
  const club = useClub()
  const toast = useToast()
  const oldDupr = club.data?.dupr_ids?.[player.id] ?? ''
  const [dupr, setDupr] = useState(oldDupr)
  const duprOk = !dupr || /^[A-Z0-9]{4,12}$/.test(dupr)
  return (
    <Sheet open onClose={onClose} title="Edit player" footer={<Button className="flex-1" busy={pending} disabled={!name.trim() || !duprOk} onClick={async () => {
      if (!await run('updatePlayer', { id: player.id, display_name: name.trim(), gender, email: email || null, phone: phone || null })) return
      if (dupr !== oldDupr && !await run('setDuprId', { player_id: player.id, dupr_id: dupr || null })) return
      toast.show('Saved.'); onClose()
    }}>Save</Button>}>
      <div className="space-y-4">
        <Field label="Name"><Input value={name} onChange={e => setName(e.target.value)} maxLength={40} /></Field>
        <Field label="Gender"><Segmented label="Gender" value={gender} onChange={setGender} options={[{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }, { value: 'unspecified', label: 'Not set' }]} /></Field>
        <Field label="Email"><Input type="email" value={email} onChange={e => setEmail(e.target.value)} /></Field>
        <Field label="Phone"><Input type="tel" value={phone} onChange={e => setPhone(e.target.value)} /></Field>
        {club.data?.dupr_ids && <Field label="DUPR ID" hint={duprOk ? 'From the player’s DUPR profile, like 0YVNWN. Used for the DUPR results file in History.' : 'A DUPR ID is 4 to 12 letters and numbers.'}>
          <Input value={dupr} onChange={e => setDupr(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} maxLength={12} autoCapitalize="characters" placeholder="Not added" />
        </Field>}
      </div>
    </Sheet>
  )
}

function AdjustRating({ player, onClose }: { player: PlayerRow; onClose: () => void }) {
  const { run, pending } = useOp()
  const [rating, setRating] = useState(String(player.current_rating))
  const [reason, setReason] = useState('')
  const r = Number(rating)
  return (
    <Sheet open onClose={onClose} title="Adjust rating" footer={<Button className="flex-1" busy={pending} disabled={!Number.isInteger(r) || r < 100 || r > 3500 || reason.trim().length < 3} onClick={async () => {
      if (await run('adjustRating', { player_id: player.id, rating: r, reason: reason.trim() }, { success: 'Rating changed and logged.' })) onClose()
    }}>Save rating</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-sub">Use this to fix a wrong starting level. The change and your reason go in the club log and the player’s history.</p>
        <Field label="New rating" hint={`Now ${player.current_rating} (${divisionOf(player.current_rating)}). Allowed 100 to 3500.`}><Input inputMode="numeric" value={rating} onChange={e => setRating(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Reason"><Input value={reason} onChange={e => setReason(e.target.value)} maxLength={200} placeholder="For example: started at the wrong level" /></Field>
      </div>
    </Sheet>
  )
}

interface AccountHit { id: string; username: string; display_name: string; area: string | null; photo_key: string | null; exact: boolean; state: 'linked' | 'asked' | 'invited' | 'none'; linked_to: string | null }

/** Admins link a player they added by hand to that person's app account. The account says yes unless it already asked to join. */
function AccountLink({ player, member, invite }: { player: PlayerRow; member: ClubMember | null; invite: LinkInvite | null }) {
  const { run, pending } = useOp()
  const [open, setOpen] = useState(false)
  if (player.has_account) return (
    <div className="relative mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-lime/10 px-3 py-2 text-sm">
      <Link2 size={15} className="text-lime" aria-hidden />
      <span className="min-w-0 flex-1">Linked to {member ? <b>@{member.username}</b> : 'an app account'}</span>
      <Button size="sm" variant="ghost" busy={pending} onClick={() => {
        if (confirm(`Unlink ${player.display_name} from ${member ? '@' + member.username : 'their app account'}? Their account leaves the club. The player, games and rank stay here.`))
          run('unlinkAccount', { player_id: player.id }, { success: 'Unlinked. The player and games stay.' })
      }}><Unlink size={15} />Unlink</Button>
    </div>
  )
  if (invite) return (
    <div className="relative mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-ink/5 px-3 py-2 text-sm">
      <Link2 size={15} className="text-sub" aria-hidden />
      <span className="min-w-0 flex-1">Waiting for <b>@{invite.username}</b> to say yes in their app</span>
      <Button size="sm" variant="ghost" busy={pending} onClick={() => run('unlinkAccount', { player_id: player.id }, { success: 'Request taken back.' })}>Cancel</Button>
    </div>
  )
  return (
    <>
      <div className="relative mt-3">
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Link2 size={15} />Link app account</Button>
      </div>
      {open && <LinkSheet player={player} onClose={() => setOpen(false)} />}
    </>
  )
}

function LinkSheet({ player, onClose }: { player: PlayerRow; onClose: () => void }) {
  const { call } = useAuth()
  const { run, pending } = useOp()
  const [u, setU] = useState('')
  const [look, setLook] = useState('')
  const q = useQuery({
    queryKey: ['accounts', player.id, look],
    queryFn: () => call<{ accounts: AccountHit[] }>('GET', `/api/accounts?player=${encodeURIComponent(player.id)}${look ? `&u=${encodeURIComponent(look)}` : ''}`),
  })
  const hits = q.data?.accounts ?? []
  const pick = async (h: AccountHit) => {
    const asked = h.state === 'asked'
    if (!confirm(asked ? `Link ${player.display_name} to @${h.username}? They already asked to join, so they are linked now.` : `Ask @${h.username} if they are ${player.display_name}? They are linked once they say yes in their app.`)) return
    if (await run('linkAccount', { player_id: player.id, member_id: h.id }, { success: asked ? 'Linked.' : `Sent. It waits for @${h.username} to say yes.` })) onClose()
  }
  return (
    <Sheet open onClose={onClose} title={`Link ${player.display_name}`}>
      <p className="text-sm text-sub">Pick their app account. They say yes in their app before it links, unless they already asked to join. Their games and rank here stay with {player.display_name}.</p>
      <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); setLook(u.trim()) }}>
        <Input value={u} onChange={e => setU(e.target.value)} placeholder="Or type their username" aria-label="Username" className="flex-1" autoCapitalize="none" />
        <Button type="submit" variant="secondary" size="sm" disabled={!u.trim()}><Search size={15} />Find</Button>
      </form>
      {q.isLoading ? <Spinner /> : !hits.length ? <p className="mt-4 text-sm text-mute">No account with a matching name yet. Ask them for their username, or have them sign up in PickleHub first.</p> : (
        <ul className="mt-3 space-y-2">
          {hits.map(h => (
            <li key={h.id} className="flex items-center gap-3 rounded-xl border border-line p-2.5">
              <Avatar name={h.display_name} photo={h.photo_key} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{h.display_name}</div>
                <div className="truncate text-xs text-sub">@{h.username}{h.area ? ` · ${h.area}` : ''}{h.state === 'asked' ? ' · asked to join' : h.state === 'invited' ? ' · request sent' : ''}</div>
              </div>
              {h.state === 'linked'
                ? <span className="text-xs text-mute">Linked to {h.linked_to}</span>
                : <Button size="sm" busy={pending} onClick={() => pick(h)}>{h.state === 'asked' ? 'Link' : 'Ask'}</Button>}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}
