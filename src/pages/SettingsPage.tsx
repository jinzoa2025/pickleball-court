import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Check, Copy, ExternalLink, KeyRound, LogOut, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import type { Role } from '@/domain/types'
import { can, useAuth, useClub, useOp } from '@/lib/session'
import { when } from '@/lib/format'
import { Button, Field, Input, Segmented, Sheet, Spinner, Toggle } from '@/components/ui'
import { InstallHelp } from '@/components/Install'
import { RoleBadge } from '@/components/RoleBadge'
import { useToast } from '@/components/Toast'
import { DisplayChoice } from '@/lib/display'

export function Card({ title, children, sub }: { title: string; sub?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="card p-4">
      <h2 className="display text-[1.25rem]">{title}</h2>
      {sub && <p className="mt-0.5 text-sm text-sub">{sub}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

export function SettingsPage() {
  const { auth, signOut } = useAuth()
  const club = useClub()
  const s = club.data
  if (club.isLoading) return <Spinner />
  if (!s || !auth) return null
  const admin = can(auth.role, 'admin')
  return (
    <div>
      <div className="eyebrow">{s.club.name}</div>
      <h1 className="display text-[1.75rem] leading-tight">Settings</h1>
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <Card title="This device" sub={<span className="inline-flex flex-wrap items-center gap-1.5">Signed in as {auth.label} <RoleBadge role={auth.role} size="xs" /></span>}>
          <div className="space-y-4">
            <DisplayChoice className="!border-0 !p-0 !shadow-none" />
            <InstallHelp />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void signOut()}><LogOut size={17} />Sign out</Button>
              {auth.backend === 'demo' && <ResetDemo onDone={() => void signOut()} />}
            </div>
          </div>
        </Card>
        {admin && (
          <Card title="Club admin" sub="Players, join requests, club details and access codes are all in one place.">
            <Link to="/admin" className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-btn)] bg-lime px-4 font-semibold text-on-lime"><ShieldCheck size={17} aria-hidden />Open club admin</Link>
          </Card>
        )}
        {admin && <MatchmakingCard />}
        {admin && <PointsCard />}
        {admin && <AuditCard />}
      </div>
    </div>
  )
}

function ResetDemo({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  return <Button variant="ghost" busy={busy} onClick={async () => { setBusy(true); const { resetDemo } = await import('@/demo/backend'); await resetDemo(); onDone() }}><RotateCcw size={16} />Reset demo</Button>
}

export function ClubCard() {
  const s = useClub().data!
  const { run, pending } = useOp()
  const [name, setName] = useState(s.club.name)
  const link = `${location.origin}/c/${s.club.slug}/board`
  return (
    <Card title="Club">
      <div className="space-y-4">
        <Field label="Club name"><div className="flex gap-2"><Input value={name} onChange={e => setName(e.target.value)} maxLength={80} />
          <Button variant="secondary" disabled={name.trim() === s.club.name || name.trim().length < 2} busy={pending} onClick={() => run('updateClub', { name: name.trim() }, { success: 'Club name saved.' })}>Save</Button></div></Field>
        <Toggle checked={s.club.public_visibility} onChange={v => run('updateClub', { public_visibility: v }, { success: v ? 'Public board is on.' : 'Public board is off.' })}
          label="Public board" hint="Anyone with the link sees live courts, the queue and the top 10. Names and scores only." />
        {s.club.public_visibility && <a href={link} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 break-all text-sm text-lime underline-offset-4 hover:underline">{link}<ExternalLink size={14} /></a>}
        <Toggle checked={s.settings.player_scoring !== 0} onChange={v => run('updateSettings', { settings: { player_scoring: v ? 1 : 0 } }, { success: v ? 'Players can keep score for their own games.' : 'Only scorers and admins keep score now.' })}
          label="Players keep score" hint="Players tap points for their own game and send the final score. A player on the other team confirms it, and it locks. Only admins can fix it after." />
        <Toggle checked={s.settings.chat_on !== 0} onChange={v => run('updateSettings', { settings: { chat_on: v ? 1 : 0 } }, { success: v ? 'Club chat is on.' : 'Club chat is off.' })}
          label="Club chat" hint="Everyone in the club can chat. Admins can remove any message." />
        <p className="text-xs text-mute">Time zone: {s.club.timezone}</p>
      </div>
    </Card>
  )
}

export function DirectoryCard() {
  const s = useClub().data!
  const { run, pending } = useOp()
  const [area, setArea] = useState(s.club.area ?? '')
  const [about, setAbout] = useState(s.club.about ?? '')
  const page = `${location.origin}/c/${s.club.slug}`
  const dirty = area.trim() !== (s.club.area ?? '') || about.trim() !== (s.club.about ?? '')
  return (
    <Card title="Club search and joining" sub="Let players find your club, see your games and ask to join with their own player account.">
      <div className="space-y-4">
        <Toggle checked={s.club.listed} onChange={v => run('updateClub', { listed: v }, { success: v ? 'Your club shows in club search.' : 'Your club is hidden from club search.' })}
          label="Show in club search" hint="Shows the club name, area, about text, member count and upcoming games. Never player details." />
        <Field label="Area" hint="City or area people search for, like BGC, Taguig."><Input value={area} onChange={e => setArea(e.target.value)} maxLength={80} /></Field>
        <Field label="About" hint="When you play, the level, fees, what to bring."><textarea value={about} onChange={e => setAbout(e.target.value)} maxLength={400} rows={3}
          className="w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2.5 text-[0.9375rem] text-ink placeholder:text-mute focus:border-lime/60 focus:outline-none" /></Field>
        <Button variant="secondary" disabled={!dirty} busy={pending} onClick={() => run('updateClub', { area: area.trim() || null, about: about.trim() || null }, { success: 'Club details saved.' })}>Save details</Button>
        <Segmented label="New players" value={s.club.join_policy} onChange={v => run('updateClub', { join_policy: v }, { success: v === 'open' ? 'Players can join right away.' : 'You say yes to each new player.' })}
          options={[{ value: 'request', label: 'I say yes first' }, { value: 'open', label: 'Anyone can join' }]} />
        <p className="text-xs text-mute">Players who scan your check-in QR code at the courts join right away, so walk-ins can play.</p>
        <a href={page} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 break-all text-sm text-lime underline-offset-4 hover:underline">{page}<ExternalLink size={14} /></a>
      </div>
    </Card>
  )
}

interface CodeRow { id: string; label: string; role: Role; created_at: number; last_used_at: number | null; revoked_at: number | null; account: string | null }
export function CodesCard({ role }: { role: Role }) {
  const { call } = useAuth()
  const s = useClub().data!
  const { run, pending } = useOp()
  const toast = useToast()
  const codes = useQuery({ queryKey: ['codes', s.club.id], queryFn: () => call<CodeRow[]>('GET', '/api/codes') })
  const [label, setLabel] = useState('')
  const [newRole, setNewRole] = useState<Role>('scorer')
  const [shown, setShown] = useState<{ code: string; label: string } | null>(null)
  const roles: { value: Role; label: string }[] = [{ value: 'player', label: 'Player' }, { value: 'scorer', label: 'Scorer' }, ...(role === 'owner' ? [{ value: 'admin' as Role, label: 'Admin' }] : [])]
  return (
    <Card title="Access codes" sub="Give each helper their own code. Turn a code off and that person is signed out everywhere.">
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <Input value={label} onChange={e => setLabel(e.target.value)} placeholder="Who is it for?" aria-label="Who is the code for" maxLength={60} />
          <Button busy={pending} disabled={!label.trim()} onClick={async () => {
            const r = await run<{ code: string }>('createAccessCode', { label: label.trim(), role: newRole })
            if (r) { setShown({ code: r.code, label: label.trim() }); setLabel('') }
          }}><KeyRound size={17} />Make code</Button>
        </div>
        <Segmented label="Role" value={newRole} onChange={setNewRole} options={roles} />
        <p className="text-xs text-mute">Players can look. Scorers run the courts and queue. Admins also manage players, codes and settings.</p>
        <ul className="divide-y divide-line">
          {(codes.data ?? []).map(c => (
            <li key={c.id} className={`flex items-center gap-2 py-2 ${c.revoked_at ? 'opacity-50' : ''}`}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{c.label} <span className="ml-1 rounded-[4px] bg-elev px-1.5 py-0.5 text-[0.6875rem] uppercase text-sub">{c.role}</span>{c.account && <span className="ml-1 text-xs font-normal text-sub">@{c.account}</span>}</div>
                <div className="text-xs text-mute">{c.revoked_at ? 'Turned off' : c.account ? 'App account. Remove it in Players with the app.' : c.last_used_at ? `Last used ${when(c.last_used_at, s.club.timezone)}` : 'Not used yet'}</div>
              </div>
              {!c.revoked_at && !c.account && c.id !== s.me.code_id && (role === 'owner' || (c.role !== 'owner' && c.role !== 'admin')) &&
                <Button size="sm" variant="ghost" onClick={() => { if (confirm(`Turn off ${c.label}'s code? Anyone using it is signed out.`)) run('revokeAccessCode', { id: c.id }, { success: `${c.label}'s code is off.` }) }}><Trash2 size={15} />Turn off</Button>}
              {c.id === s.me.code_id && <span className="text-xs text-lime">This device</span>}
            </li>
          ))}
        </ul>
      </div>
      <Sheet open={!!shown} onClose={() => setShown(null)} title="New access code" footer={<Button className="flex-1" onClick={() => setShown(null)}>Done</Button>}>
        <p className="text-sm text-sub">Send this to {shown?.label}. It is shown only once, so copy it now.</p>
        <div className="mt-4 flex items-center gap-2 rounded-[var(--radius-btn)] border border-lime/50 bg-bg p-3 shadow-[var(--shadow-glow)]">
          <code className="tnum flex-1 break-all text-lg font-semibold tracking-wider text-lime">{shown?.code}</code>
          <Button size="sm" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(shown!.code); toast.show('Code copied.') }}><Copy size={15} />Copy</Button>
        </div>
      </Sheet>
    </Card>
  )
}

const KNOBS: { key: string; label: string; hint: string; step?: number }[] = [
  { key: 'partner_weight', label: 'Avoid repeat partners', hint: 'Higher means people rotate partners more.' },
  { key: 'opponent_weight', label: 'Avoid repeat opponents', hint: 'Higher means fewer rematches.' },
  { key: 'skill_weight', label: 'Balance by skill', hint: 'Used by balanced open play. 0 ignores skill.', step: 0.1 },
  { key: 'lookahead', label: 'Look further down the queue', hint: 'Extra players the draw may consider to mix groups. 0 keeps strict order.' },
  { key: 'max_bypasses', label: 'Most times a player can wait extra', hint: 'After this many, they must play next.' },
]
function MatchmakingCard() {
  const s = useClub().data!
  const { run, pending } = useOp()
  const cur = s.settings as unknown as Record<string, number>
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(KNOBS.map(k => [k.key, String(cur[k.key])])))
  const changed = Object.fromEntries(KNOBS.filter(k => Number(v[k.key]) !== cur[k.key] && v[k.key] !== '').map(k => [k.key, Number(v[k.key])]))
  return (
    <Card title="Matchmaking" sub="The longest waiting players always play first. These only change how they are split.">
      <div className="grid gap-3 sm:grid-cols-2">
        {KNOBS.map(k => (
          <Field key={k.key} label={k.label} hint={k.hint}>
            <Input inputMode="decimal" value={v[k.key]} onChange={e => setV({ ...v, [k.key]: e.target.value.replace(/[^\d.]/g, '') })} />
          </Field>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <Button busy={pending} disabled={!Object.keys(changed).length} onClick={() => run('updateSettings', { settings: changed }, { success: 'Saved. New sessions use these settings.' })}><Check size={17} />Save</Button>
        <Button variant="ghost" disabled={!Object.keys(changed).length} onClick={() => setV(Object.fromEntries(KNOBS.map(k => [k.key, String(cur[k.key])])))}>Undo</Button>
      </div>
      <p className="mt-2 text-xs text-mute">A running session keeps the settings it started with.</p>
    </Card>
  )
}

const POINTS: { key: string; label: string; hint: string }[] = [
  { key: 'pts_win', label: 'Win', hint: 'Points every player on the winning team gets.' },
  { key: 'pts_loss', label: 'Loss', hint: 'Points every player on the losing team gives up.' },
  { key: 'pts_upset', label: 'Upset win, extra', hint: 'For beating a pair rated higher by the gap below.' },
  { key: 'pts_big_win', label: 'Big win, extra', hint: 'For winning by the margin below or more.' },
  { key: 'pts_tough_loss', label: 'Tough opponent, back', hint: 'Taken off a loss to a pair rated higher by the gap below.' },
  { key: 'pts_close_loss', label: 'Close game, back', hint: 'Taken off a loss by just 2 points.' },
  { key: 'upset_gap', label: 'Stronger pair gap', hint: 'A pair counts as stronger when its average rating is this much higher.' },
  { key: 'big_win_by', label: 'Big win margin', hint: 'A win by this many points or more is a big win.' },
  { key: 'min_rank_games', label: 'New rating tag', hint: 'Shows "New" on a player until this many ranked games. It does not change their points.' },
]
function PointsCard() {
  const s = useClub().data!
  const { run, pending } = useOp()
  const cur = s.settings as unknown as Record<string, number>
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(POINTS.map(k => [k.key, String(cur[k.key])])))
  const [ask, setAsk] = useState(false)
  const changed = Object.fromEntries(POINTS.filter(k => Number(v[k.key]) !== cur[k.key] && v[k.key] !== '').map(k => [k.key, Number(v[k.key])]))
  const rc = s.recount
  return (
    <Card title="Ranked points" sub="Every ranked game gives set points for a win or a loss, plus these extras. Each game shows how its points add up.">
      <div className="grid grid-cols-2 gap-3">
        {POINTS.map(k => (
          <Field key={k.key} label={k.label} hint={k.hint}>
            <Input inputMode="numeric" value={v[k.key]} onChange={e => setV({ ...v, [k.key]: e.target.value.replace(/[^\d]/g, '') })} />
          </Field>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <Button busy={pending} disabled={!Object.keys(changed).length} onClick={() => run('updateSettings', { settings: changed }, { success: 'Saved. The next ranked games use these points.' })}><Check size={17} />Save</Button>
        <Button variant="ghost" disabled={!Object.keys(changed).length} onClick={() => setV(Object.fromEntries(POINTS.map(k => [k.key, String(cur[k.key])])))}>Undo</Button>
      </div>
      <div className="mt-5 border-t border-line pt-4">
        <div className="font-semibold">Recount past games</div>
        <p className="mt-1 text-sm text-sub">Counts every ranked game again with these points, from each player's starting rating. Today's ratings are saved first, so you can undo it until the next ranked game ends.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setAsk(true)}><RotateCcw size={16} />Recount past games</Button>
          {rc?.can_undo && <Button variant="ghost" busy={pending} onClick={() => run('undoRecount', {}, { success: 'Undone. Ratings are back to before the recount.' })}>Undo the recount</Button>}
        </div>
        {rc && <p className="mt-2 text-xs text-mute">Last recount {when(rc.at, s.club.timezone)}{rc.can_undo ? '' : '. Ranked games have ended since, so it can no longer be undone.'}</p>}
      </div>
      <Sheet open={ask} onClose={() => setAsk(false)} title="Recount past games?"
        footer={<><Button variant="ghost" className="flex-1" onClick={() => setAsk(false)}>Not now</Button>
          <Button className="flex-1" busy={pending} onClick={async () => { if (await run('recountRatings', { confirm: 'RECOUNT' }, { success: 'Recounted. Every ranked game now uses fixed points.' })) setAsk(false) }}>Recount</Button></>}>
        <p className="text-sm text-sub">Every player's rating and place can change. Each past game will show its points breakdown. You can undo this until the next ranked game ends.</p>
      </Sheet>
    </Card>
  )
}

function AuditCard() {
  const { call } = useAuth()
  const s = useClub().data!
  const [open, setOpen] = useState(false)
  const log = useQuery({ queryKey: ['audit', s.club.id, s.seq], queryFn: () => call<{ id: number; actor: string; action: string; details: string; created_at: number }[]>('GET', '/api/audit'), enabled: open })
  return (
    <Card title="Club log" sub="Every change, who made it and when.">
      {!open ? <Button variant="secondary" onClick={() => setOpen(true)}>Show the log</Button> : log.isLoading ? <Spinner /> : (
        <ul className="max-h-80 divide-y divide-line overflow-y-auto text-sm">
          {(log.data ?? []).map(e => (
            <li key={e.id} className="py-2">
              <div className="flex justify-between gap-2"><span className="font-medium">{e.action.replace('.', ' ')}</span><span className="shrink-0 text-xs text-mute">{when(e.created_at, s.club.timezone)}</span></div>
              <div className="truncate text-xs text-sub">{e.actor} · {e.details === '{}' ? '' : e.details}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
