import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ListPlus, Plus, Shuffle, Trash2, UsersRound } from 'lucide-react'
import { T_FORMAT_LABEL, T_LIMITS, hasBracket, hasGroups, isDouble, setupProblem, type TData, type TFormat } from '@/domain/tournament'
import type { PlayerRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Button, Field, IconButton, Input, Segmented, Select, Sheet, Toggle } from '@/components/ui'

interface Row { key: string; id?: string; name: string; players?: string[] }
const FORMAT_HELP: Record<TFormat, string> = {
  round_robin: 'Everyone plays everyone in their group. The best record wins.',
  groups_single: 'Round robin groups first. The top teams go on to a bracket. Lose once in the bracket and you are out.',
  groups_double: 'Round robin groups first. The top teams go on to a bracket. Lose twice in the bracket and you are out.',
  single: 'Straight to a bracket. Lose once and you are out.',
  double: 'Straight to a bracket. Lose twice and you are out.',
}
let k = 0
const key = () => `r${++k}`

/** Make a tournament, or change one. Once scores are in, only names and the points a game goes to can change. */
export function SetupSheet({ onClose, players, edit, onMade }: {
  onClose: () => void; players: PlayerRow[]
  edit?: { id: string; name: string; data: TData }
  onMade?: (id: string) => void
}) {
  const { run, pending } = useOp()
  const locked = !!edit && edit.data.matches.some(m => m.score)
  const [name, setName] = useState(edit?.name ?? '')
  const [format, setFormat] = useState<TFormat>(edit?.data.format ?? 'groups_single')
  const [groups, setGroups] = useState(edit ? Math.max(1, edit.data.groups.length) : 2)
  const [advance, setAdvance] = useState(edit?.data.advance || 2)
  const [target, setTarget] = useState(String(edit?.data.target ?? 11))
  const [reset, setReset] = useState(edit?.data.reset ?? true)
  const [rows, setRows] = useState<Row[]>(() => edit ? edit.data.teams.map(t => ({ key: key(), id: t.id, name: t.name, players: t.players })) : [])
  const [paste, setPaste] = useState(false)
  const [pair, setPair] = useState(false)

  const filled = rows.filter(r => r.name.trim())
  const problem = useMemo(() => setupProblem({ format, target: Number(target), groups, advance, reset, teams: filled.map((r, i) => ({ id: r.id ?? `n${i}`, name: r.name })) }), [format, target, groups, advance, reset, filled])
  const perGroup = filled.length && hasGroups(format) ? Math.floor(filled.length / groups) : 0
  const extra = filled.length && hasGroups(format) ? filled.length % groups : 0

  const move = (i: number, by: number) => setRows(rs => { const n = [...rs]; const [x] = n.splice(i, 1); n.splice(i + by, 0, x); return n })
  const add = (names: { name: string; players?: string[] }[]) => setRows(rs => [...rs.filter(r => r.name.trim()), ...names.map(n => ({ key: key(), ...n }))].slice(0, T_LIMITS.teams))

  const save = async () => {
    const teams = filled.map(r => ({ id: r.id, name: r.name.trim(), players: r.players }))
    if (edit) {
      const args: Record<string, unknown> = { id: edit.id, name: name.trim(), target: Number(target), teams }
      if (!locked) Object.assign(args, { format, groups, advance, reset, redraw: true })
      if (await run('editTournament', args, { success: 'Tournament saved.' })) onClose()
    } else {
      const r = await run<{ id: string }>('createTournament', { name: name.trim(), format, groups, advance, reset, target: Number(target), teams }, { success: 'Tournament made.' })
      if (r) { onClose(); onMade?.(r.id) }
    }
  }

  return (
    <Sheet open onClose={onClose} title={edit ? 'Change tournament' : 'New tournament'} wide
      footer={<>
        <Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button className="flex-[2]" size="lg" disabled={!name.trim() || !!problem} busy={pending} onClick={save}>{edit ? 'Save' : 'Make tournament'}</Button>
      </>}>
      <div className="space-y-5">
        <Field label="Name"><Input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Women's doubles" /></Field>

        {locked ? <p className="rounded-[var(--radius-btn)] border border-line bg-bg p-3 text-sm text-sub">Scores are in, so the teams, groups and format stay as they are. You can still change names and the points a game goes to.</p> : (
          <div>
            <span className="mb-1.5 block text-[0.9375rem] font-semibold">How it runs</span>
            <div role="radiogroup" aria-label="How it runs" className="grid gap-2">
              {(Object.keys(T_FORMAT_LABEL) as TFormat[]).map(f => (
                <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => setFormat(f)}
                  className={`rounded-[var(--radius-btn)] border p-3 text-left transition ${format === f ? 'border-lime/70 bg-lime/10' : 'border-line bg-bg hover:border-lime/40'}`}>
                  <span className="flex items-center gap-2 text-base font-semibold"><span className={`size-4 shrink-0 rounded-full border-2 ${format === f ? 'border-lime bg-lime' : 'border-sub'}`} aria-hidden />{T_FORMAT_LABEL[f]}</span>
                  <span className="mt-0.5 block pl-6 text-sm text-sub">{FORMAT_HELP[f]}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {!locked && hasGroups(format) && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Stepper label="Groups" value={groups} min={1} max={T_LIMITS.groups} onChange={setGroups} />
            {hasBracket(format) && <Stepper label="Teams that go on from each group" value={advance} min={1} max={Math.max(1, perGroup || 8)} onChange={setAdvance} />}
            {filled.length > 0 && <p className="text-sm text-sub sm:col-span-2">{filled.length} teams in {groups} {groups === 1 ? 'group' : 'groups'}: {extra ? `${extra} ${extra === 1 ? 'group has' : 'groups have'} ${perGroup + 1} teams, the rest have ${perGroup}` : `${perGroup} teams each`}.{hasBracket(format) ? ` ${advance * groups} teams go on to the bracket.` : ''}</p>}
          </div>
        )}

        <div>
          <span className="mb-1.5 block text-[0.9375rem] font-semibold">Games to</span>
          <Segmented label="Games to" value={target} onChange={setTarget} options={['11', '15', '21'].map(v => ({ value: v, label: v }))} />
        </div>

        {!locked && isDouble(format) && <Toggle checked={reset} onChange={setReset} label="Second final if needed" hint="If the team from the losers bracket wins the final, they play once more, so both teams have lost twice." />}

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[0.9375rem] font-semibold">Teams ({filled.length})</span>
            {!locked && filled.length > 1 && <Button variant="ghost" size="sm" onClick={() => setRows(rs => [...rs].sort(() => Math.random() - 0.5))}><Shuffle size={15} />Mix up the order</Button>}
          </div>
          {!locked && <p className="mt-0.5 text-sm text-mute">Put the strongest teams first. Groups and the bracket use this order to keep the top teams apart.</p>}
          <ol className="mt-2 space-y-2">
            {rows.map((r, i) => (
              <li key={r.key} className="flex items-center gap-1.5 max-[400px]:gap-0.5">
                <span className="tnum w-6 shrink-0 text-center text-sm text-sub max-[400px]:w-5">{i + 1}</span>
                <Input value={r.name} maxLength={T_LIMITS.name} aria-label={`Team ${i + 1} name`} placeholder="Ana and Bea"
                  onChange={e => setRows(rs => rs.map(x => x.key === r.key ? { ...x, name: e.target.value } : x))} className="min-w-0 flex-1" />
                {!locked && <>
                  <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="size-10 max-[400px]:size-9"><ArrowUp size={17} /></IconButton>
                  <IconButton label="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="size-10 max-[400px]:size-9"><ArrowDown size={17} /></IconButton>
                  <IconButton label={`Remove ${r.name || 'team'}`} onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))} className="size-10 max-[400px]:size-9"><Trash2 size={17} /></IconButton>
                </>}
              </li>
            ))}
          </ol>
          {!locked && (
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              <Button variant="secondary" onClick={() => setRows(rs => [...rs, { key: key(), name: '' }])}><Plus size={16} />Add a team</Button>
              <Button variant="secondary" onClick={() => setPair(true)}><UsersRound size={16} />Pair two players</Button>
              <Button variant="secondary" onClick={() => setPaste(true)}><ListPlus size={16} />Paste a list</Button>
            </div>
          )}
        </div>
        {problem && filled.length > 0 && <p className="text-sm text-warn">{problem}</p>}
      </div>
      {paste && <PasteTeams onClose={() => setPaste(false)} onAdd={names => { add(names.map(n => ({ name: n }))); setPaste(false) }} />}
      {pair && <PairPlayers players={players} taken={new Set(rows.flatMap(r => r.players ?? []))} onClose={() => setPair(false)} onAdd={t => { add([t]); setPair(false) }} />}
    </Sheet>
  )
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div>
      <span className="mb-1.5 block text-[0.9375rem] font-semibold">{label}</span>
      <div className="flex items-center gap-2">
        <Button variant="secondary" aria-label={`Fewer: ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className="w-12">−</Button>
        <span className="display tnum min-w-10 text-center text-[1.75rem]">{value}</span>
        <Button variant="secondary" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} className="w-12">+</Button>
      </div>
    </div>
  )
}

function PasteTeams({ onClose, onAdd }: { onClose: () => void; onAdd: (names: string[]) => void }) {
  const [text, setText] = useState('')
  const names = text.split('\n').map(l => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean).map(n => n.slice(0, T_LIMITS.name))
  return (
    <Sheet open onClose={onClose} title="Paste a list of teams"
      footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-[2]" disabled={!names.length} onClick={() => onAdd(names)}>Add {names.length || ''} {names.length === 1 ? 'team' : 'teams'}</Button></>}>
      <p className="text-sm text-sub">One team on each line, strongest first. Numbers at the start of a line are left out.</p>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={8} placeholder={'1. Ana and Bea\n2. Carla and Dina\n3. Ella and Faye'}
        className="mt-3 w-full rounded-[var(--radius-btn)] border border-line bg-bg p-3 text-base text-ink placeholder:text-mute focus:border-lime/70 focus:outline-none" />
    </Sheet>
  )
}

function PairPlayers({ players, taken, onClose, onAdd }: { players: PlayerRow[]; taken: Set<string>; onClose: () => void; onAdd: (t: { name: string; players: string[] }) => void }) {
  const list = players.filter(p => !p.archived_at && !taken.has(p.id))
  const [a, setA] = useState(''), [b, setB] = useState('')
  const pa = list.find(p => p.id === a), pb = list.find(p => p.id === b)
  const first = (n: string) => n.split(' ')[0]
  const name = pa && pb ? `${first(pa.display_name)} and ${first(pb.display_name)}` : ''
  return (
    <Sheet open onClose={onClose} title="Pair two players"
      footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-[2]" disabled={!pa || !pb} onClick={() => onAdd({ name, players: [a, b] })}>Add team</Button></>}>
      <div className="space-y-4">
        <Field label="First player"><Select value={a} onChange={e => setA(e.target.value)}><option value="">Pick a player</option>{list.filter(p => p.id !== b).map(p => <option key={p.id} value={p.id}>{p.display_name}</option>)}</Select></Field>
        <Field label="Second player"><Select value={b} onChange={e => setB(e.target.value)}><option value="">Pick a player</option>{list.filter(p => p.id !== a).map(p => <option key={p.id} value={p.id}>{p.display_name}</option>)}</Select></Field>
        {name && <p className="text-base">The team will be called <b>{name}</b>. You can change the name after.</p>}
      </div>
    </Sheet>
  )
}
