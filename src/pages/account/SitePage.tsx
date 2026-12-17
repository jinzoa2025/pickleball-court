import { AccountForm } from './AccountForm'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, LogIn, Pencil, Plus, Search, ShieldCheck, Trash2 } from 'lucide-react'
import { useMe, useMember, type ClubAuthReply } from '@/lib/member'
import { useAuth } from '@/lib/session'
import { Avatar, Button, Empty, Field, Input, Segmented, Sheet, Spinner, Stat, Toggle } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { AccountShell } from './Shell'

interface SiteClub { id: string; name: string; slug: string; area: string | null; about: string | null; listed: number; created_at: number; players: number; accounts: number; pending: number; games: number; live_title: string | null; last_active: number | null }
interface SiteLink { club_id: string; status: 'approved' | 'pending'; name: string; slug: string }
interface SiteMember { id: string; username: string; display_name: string; area: string | null; created_at: number; photo_key: string | null; last_signin: number | null; me: boolean; site_admin: boolean; clubs: SiteLink[] }
interface Site { clubs: SiteClub[]; members: SiteMember[] }

const day = (ms: number | null) => (ms ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(ms) : 'Never')
const errText = (x: unknown, f: string) => (x instanceof Error ? x.message : f)

/** The site owner's page: every club and every player account. */
export function SitePage() {
  const me = useMe()
  const { call, member } = useMember()
  const site = useQuery({ queryKey: ['site'], queryFn: () => call<Site>('GET', '/api/site'), enabled: !!me.data?.site_admin })
  const [tab, setTab] = useState<'clubs' | 'accounts'>('clubs')
  if (!member) return (
    <AccountShell back={{ to: '/me', label: 'Me' }}>
      <p className="eyebrow flex items-center gap-1.5"><ShieldCheck size={14} aria-hidden />Site owner</p>
      <h1 className="display mb-4 mt-1 text-[2.25rem]">Site admin</h1>
      <AccountForm intro="Sign in with the site owner's account to see every club and account. Tap I have an account first." />
    </AccountShell>
  )
  if (me.isLoading) return <AccountShell back={{ to: '/me', label: 'Me' }}><Spinner /></AccountShell>
  if (!me.data?.site_admin) return <AccountShell back={{ to: '/me', label: 'Me' }}><Empty title="Not for this account" body="Only the site owner can open this page." /></AccountShell>
  const d = site.data
  return (
    <AccountShell back={{ to: '/me', label: 'Me' }}>
      <p className="eyebrow flex items-center gap-1.5"><ShieldCheck size={14} aria-hidden />Site owner</p>
      <h1 className="display mt-1 text-[2.25rem]">Site admin</h1>
      {!d ? (site.isError ? <Empty title="Could not load" body={errText(site.error, 'Try again.')} /> : <Spinner />) : (
        <>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Stat label="Clubs" value={d.clubs.length} accent />
            <Stat label="Accounts" value={d.members.length} />
            <Stat label="Players" value={d.clubs.reduce((n, c) => n + c.players, 0)} />
          </div>
          <div className="mt-5"><Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'clubs', label: `Clubs (${d.clubs.length})` }, { value: 'accounts', label: `Accounts (${d.members.length})` }]} /></div>
          {tab === 'clubs' ? <Clubs clubs={d.clubs} /> : <Accounts members={d.members} />}
        </>
      )}
    </AccountShell>
  )
}

function useRefresh() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['site'] })
}

function Clubs({ clubs }: { clubs: SiteClub[] }) {
  const { call, member } = useMember()
  const { adopt } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState<SiteClub | null>(null)
  const [del, setDel] = useState<SiteClub | null>(null)
  const [add, setAdd] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const list = useMemo(() => clubs.filter(c => `${c.name} ${c.slug} ${c.area ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), [clubs, q])
  const open = async (c: SiteClub) => {
    setBusy(c.id)
    try {
      const a = await call<ClubAuthReply>('POST', `/api/site/clubs/${c.id}/enter`, {})
      adopt({ ...a, backend: member?.backend ?? 'cloud' })
      nav('/admin')
    } catch (x) { toast.show(errText(x, 'Could not open the club.'), 'error') } finally { setBusy(null) }
  }
  return (
    <section className="mt-4">
      <div className="flex gap-2">
        <label className="relative flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-mute" aria-hidden /><Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search clubs" className="pl-9" aria-label="Search clubs" /></label>
        <Button onClick={() => setAdd(true)}><Plus size={17} aria-hidden />Add club</Button>
      </div>
      <ul className="mt-3 space-y-2">
        {list.map(c => (
          <li key={c.id} className="card p-3">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><span className="truncate font-semibold">{c.name}</span>
                  {c.live_title && <span className="flex items-center gap-1 rounded-[4px] bg-lime/10 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-lime"><span className="live-dot size-1.5 rounded-full bg-lime" />Live</span>}</div>
                <p className="truncate text-xs text-mute">/{c.slug}{c.area ? ` · ${c.area}` : ''}{c.listed ? ' · In club search' : ''}</p>
                <p className="mt-1 text-sm text-sub">{c.players} players · {c.accounts} app accounts{c.pending ? ` · ${c.pending} waiting` : ''} · {c.games} games</p>
                <p className="text-xs text-mute">Made {day(c.created_at)} · Last change {day(c.last_active)}</p>
              </div>
            </div>
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={() => open(c)} busy={busy === c.id}><LogIn size={15} aria-hidden />Open</Button>
              <Button size="sm" variant="ghost" onClick={() => setEdit(c)}><Pencil size={15} aria-hidden />Edit</Button>
              <span className="flex-1" />
              <Button size="sm" variant="ghost" className="text-err" onClick={() => setDel(c)}><Trash2 size={15} aria-hidden />Delete</Button>
            </div>
          </li>
        ))}
        {!list.length && <li className="py-6 text-center text-sm text-mute">No clubs match.</li>}
      </ul>
      {edit && <EditClub club={edit} onClose={() => setEdit(null)} />}
      {del && <ConfirmDelete what="club" name={del.name} typed={del.slug} path={`/api/site/clubs/${del.id}/delete`}
        lines={[`Its ${del.players} players, ${del.games} games, rankings and history are removed for good.`, 'App accounts stay, but they leave this club.', 'Anyone signed in to this club is signed out.']}
        onClose={() => setDel(null)} />}
      {add && <AddClub onClose={() => setAdd(false)} />}
    </section>
  )
}

function EditClub({ club, onClose }: { club: SiteClub; onClose: () => void }) {
  const { call } = useMember()
  const refresh = useRefresh()
  const toast = useToast()
  const [name, setName] = useState(club.name)
  const [slug, setSlug] = useState(club.slug)
  const [area, setArea] = useState(club.area ?? '')
  const [about, setAbout] = useState(club.about ?? '')
  const [listed, setListed] = useState(!!club.listed)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await call('POST', `/api/site/clubs/${club.id}`, { name, slug, area: area.trim() || null, about: about.trim() || null, listed }); await refresh(); toast.show('Club saved.'); onClose() }
    catch (x) { toast.show(errText(x, 'Could not save.'), 'error') } finally { setBusy(false) }
  }
  return (
    <Sheet open onClose={onClose} title="Edit club" footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" busy={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Club name"><Input value={name} onChange={e => setName(e.target.value)} /></Field>
        <Field label="Club link" hint={slug !== club.slug ? 'Old links and QR codes with the old link stop working.' : undefined}><Input value={slug} onChange={e => setSlug(e.target.value.toLowerCase())} /></Field>
        <Field label="Area"><Input value={area} onChange={e => setArea(e.target.value)} /></Field>
        <Field label="About"><Input value={about} onChange={e => setAbout(e.target.value)} /></Field>
        <Toggle checked={listed} onChange={setListed} label="Show in club search" />
      </div>
    </Sheet>
  )
}

function AddClub({ onClose }: { onClose: () => void }) {
  const { call } = useMember()
  const refresh = useRefresh()
  const toast = useToast()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const make = async () => {
    setBusy(true)
    try { const r = await call<{ owner_code: string }>('POST', '/api/site/clubs', { name, slug }); setCode(r.owner_code); await refresh() }
    catch (x) { toast.show(errText(x, 'Could not make the club.'), 'error') } finally { setBusy(false) }
  }
  const auto = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  return (
    <Sheet open onClose={onClose} title={code ? 'Club made' : 'Add club'} footer={code ? <Button className="flex-1" onClick={onClose}>Done</Button> : <><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" busy={busy} onClick={make}>Make club</Button></>}>
      {code ? (
        <div className="space-y-3">
          <p className="text-sub">Give this owner code to the person who runs the club. It shows only once.</p>
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(code); toast.show('Code copied.') }} className="card flex w-full items-center justify-between gap-2 p-4 font-mono text-lg tracking-wider">{code}<Copy size={18} aria-hidden /></button>
          <p className="text-sm text-mute">You can also open the club from this page at any time.</p>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Club name"><Input value={name} onChange={e => { setName(e.target.value); if (!slug || slug === auto(name)) setSlug(auto(e.target.value)) }} /></Field>
          <Field label="Club link" hint="Letters, digits and dashes"><Input value={slug} onChange={e => setSlug(e.target.value.toLowerCase())} /></Field>
        </div>
      )}
    </Sheet>
  )
}

function Accounts({ members }: { members: SiteMember[] }) {
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState<SiteMember | null>(null)
  const [del, setDel] = useState<SiteMember | null>(null)
  const [add, setAdd] = useState(false)
  const list = useMemo(() => members.filter(m => `${m.display_name} ${m.username} ${m.area ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), [members, q])
  return (
    <section className="mt-4">
      <div className="flex gap-2">
        <label className="relative flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-mute" aria-hidden /><Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search accounts" className="pl-9" aria-label="Search accounts" /></label>
        <Button onClick={() => setAdd(true)}><Plus size={17} aria-hidden />Add account</Button>
      </div>
      <ul className="mt-3 space-y-2">
        {list.map(m => (
          <li key={m.id} className="card flex items-start gap-3 p-3">
            <Avatar name={m.display_name} size={40} photo={m.photo_key} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{m.display_name} <span className="font-normal text-sub">@{m.username}</span>{m.me && <span className="ml-1.5 rounded-[4px] bg-lime/10 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-lime">You</span>}</p>
              <p className="text-xs text-mute">Joined {day(m.created_at)} · Last sign-in {day(m.last_signin)}</p>
              <p className="mt-1 text-sm text-sub">{m.clubs.length ? m.clubs.map(c => c.status === 'pending' ? `${c.name} (waiting)` : c.name).join(', ') : 'No clubs'}</p>
            </div>
            <div className="flex shrink-0 flex-col gap-1">
              <Button size="sm" variant="ghost" onClick={() => setEdit(m)}><Pencil size={15} aria-hidden />Edit</Button>
              {!m.site_admin && <Button size="sm" variant="ghost" className="text-err" onClick={() => setDel(m)}><Trash2 size={15} aria-hidden />Delete</Button>}
            </div>
          </li>
        ))}
        {!list.length && <li className="py-6 text-center text-sm text-mute">No accounts match.</li>}
      </ul>
      <p className="mt-3 text-xs text-mute">To add or remove someone in a club, open that club and use Admin.</p>
      {edit && <EditAccount m={edit} onClose={() => setEdit(null)} />}
      {del && <ConfirmDelete what="account" name={`${del.display_name} (@${del.username})`} typed={del.username} path={`/api/site/members/${del.id}/delete`}
        lines={['They are signed out and cannot sign in again.', `They leave ${del.clubs.length ? del.clubs.map(c => c.name).join(', ') : 'no clubs'}.`, 'Their past games stay in club history as Former player.']}
        onClose={() => setDel(null)} />}
      {add && <AddAccount onClose={() => setAdd(false)} />}
    </section>
  )
}

function EditAccount({ m, onClose }: { m: SiteMember; onClose: () => void }) {
  const { call } = useMember()
  const refresh = useRefresh()
  const qc = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState(m.display_name)
  const [user, setUser] = useState(m.username)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await call('POST', `/api/site/members/${m.id}`, { display_name: name, username: user, ...(pw ? { password: pw } : {}) }); await refresh(); void qc.invalidateQueries({ queryKey: ['me'] }); toast.show(pw ? 'Saved. Give them the new password.' : 'Account saved.'); onClose() }
    catch (x) { toast.show(errText(x, 'Could not save.'), 'error') } finally { setBusy(false) }
  }
  return (
    <Sheet open onClose={onClose} title="Edit account" footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" busy={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Name"><Input value={name} onChange={e => setName(e.target.value)} /></Field>
        <Field label="Username"><Input value={user} onChange={e => setUser(e.target.value.toLowerCase())} autoCapitalize="none" /></Field>
        <Field label="New password" hint={m.me ? 'Leave empty to keep it.' : 'Leave empty to keep it. A new one signs them out everywhere.'}><Input type="text" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" /></Field>
      </div>
    </Sheet>
  )
}

function AddAccount({ onClose }: { onClose: () => void }) {
  const { call } = useMember()
  const refresh = useRefresh()
  const toast = useToast()
  const [name, setName] = useState('')
  const [user, setUser] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const make = async () => {
    setBusy(true)
    try { await call('POST', '/api/site/members', { display_name: name || user, username: user, password: pw }); await refresh(); toast.show('Account made. Give them the username and password.'); onClose() }
    catch (x) { toast.show(errText(x, 'Could not make the account.'), 'error') } finally { setBusy(false) }
  }
  return (
    <Sheet open onClose={onClose} title="Add account" footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" busy={busy} onClick={make}>Make account</Button></>}>
      <div className="space-y-3">
        <Field label="Name"><Input value={name} onChange={e => setName(e.target.value)} /></Field>
        <Field label="Username"><Input value={user} onChange={e => setUser(e.target.value.toLowerCase())} autoCapitalize="none" /></Field>
        <Field label="Password" hint="At least 8 characters"><Input type="text" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" /></Field>
      </div>
    </Sheet>
  )
}

function ConfirmDelete({ what, name, typed, path, lines, onClose }: { what: string; name: string; typed: string; path: string; lines: string[]; onClose: () => void }) {
  const { call } = useMember()
  const refresh = useRefresh()
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = text.trim().toLowerCase() === typed
  const go = async () => {
    setBusy(true)
    try { await call('POST', path, { confirm: text }); await refresh(); toast.show(`Deleted ${name}.`); onClose() }
    catch (x) { toast.show(errText(x, 'Could not delete.'), 'error') } finally { setBusy(false) }
  }
  return (
    <Sheet open onClose={onClose} title={`Delete ${what}?`} footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Keep</Button><Button variant="danger" className="flex-1" busy={busy} disabled={!ready} onClick={go}>Delete</Button></>}>
      <p className="font-semibold">{name}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-sub">{lines.map(l => <li key={l}>{l}</li>)}<li>This cannot be undone.</li></ul>
      <div className="mt-4"><Field label={`Type ${typed} to confirm`}><Input value={text} onChange={e => setText(e.target.value)} autoCapitalize="none" autoComplete="off" /></Field></div>
    </Sheet>
  )
}
