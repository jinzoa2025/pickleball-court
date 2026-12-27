import { useState } from 'react'
import { FORMAT_LABEL, MODE_LABEL, type CompetitionMode, type MatchFormat } from '@/domain/types'
import type { ClubState, PlayerRow, QueueRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Avatar, Button, Field, Input, Segmented, Select, Sheet, Toggle } from '@/components/ui'
import { FORMAT_HINT } from '@/components/DrawHelp'
import { MODE_HINT, WinnersToggles } from './TeamsSheet'

const FORMATS = Object.keys(FORMAT_LABEL) as MatchFormat[]
const MODES = Object.keys(MODE_LABEL) as CompetitionMode[]

export function StartSessionSheet({ open, onClose, state }: { open: boolean; onClose: () => void; state: ClubState }) {
  const { run, pending } = useOp()
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone: state.club.timezone }).format(Date.now())
  const [title, setTitle] = useState(`${weekday} open play`)
  const [courts, setCourts] = useState(Math.max(2, state.courts.filter(c => c.active).length))
  const [mode, setMode] = useState<CompetitionMode>('balanced')
  const [format, setFormat] = useState<MatchFormat>('open')
  const [ranked, setRanked] = useState(true)
  const [winners, setWinners] = useState(false)
  const [keepTeams, setKeepTeams] = useState(true)
  const [target, setTarget] = useState(String(state.settings.default_target))
  const start = async () => {
    const r = await run<{ id: string }>('createSession', { title: title.trim() || 'Open play', court_count: courts, mode, format, ranked, target: Number(target), winners }, { success: 'Session started. Check players in.' })
    if (r && winners && !keepTeams) await run('updateSession', { session_id: r.id, keep_teams: false }, { quiet: true })
    if (r) onClose()
  }
  return (
    <Sheet open={open} onClose={onClose} title="Start a session" footer={<Button className="flex-1" size="lg" busy={pending} onClick={start}>Start session</Button>}>
      <div className="space-y-4">
        <Field label="Name"><Input value={title} onChange={e => setTitle(e.target.value)} maxLength={80} /></Field>
        <Field label="Courts">
          <div className="flex items-center gap-3">
            <Button variant="secondary" aria-label="Fewer courts" disabled={courts <= 1} onClick={() => setCourts(c => c - 1)}>−</Button>
            <output className="display tnum w-10 text-center text-3xl">{courts}</output>
            <Button variant="secondary" aria-label="More courts" disabled={courts >= 12} onClick={() => setCourts(c => c + 1)}>+</Button>
          </div>
        </Field>
        <Field label="How teams are made" hint={MODE_HINT[mode]}>
          <Select value={mode} onChange={e => setMode(e.target.value as CompetitionMode)}>{MODES.map(m => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</Select>
        </Field>
        <WinnersToggles winners={winners} keepTeams={keepTeams} onWinners={setWinners} onKeepTeams={setKeepTeams} />
        <Field label="Format" hint={FORMAT_HINT[format]}><Select value={format} onChange={e => setFormat(e.target.value as MatchFormat)}>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</Select></Field>
        <Field label="Play to">
          <Segmented label="Play to" value={target} onChange={setTarget} options={['11', '15', '21'].map(v => ({ value: v, label: `${v} points` }))} />
        </Field>
        <Toggle checked={ranked} onChange={setRanked} label="Ranked games" hint="Ranked games change ratings. Casual games only count wins and losses." />
      </div>
    </Sheet>
  )
}

export function ManualTeamsSheet({ open, onClose, sessionId, queue, byId, format, initialA = [], initialB = [] }: { open: boolean; onClose: () => void; sessionId: string; queue: QueueRow[]; byId: Map<string, PlayerRow>; format: MatchFormat; initialA?: string[]; initialB?: string[] }) {
  const { run, pending } = useOp()
  const [a, setA] = useState<string[]>(initialA)
  const [b, setB] = useState<string[]>(initialB)
  const changing = initialA.length + initialB.length > 0
  const [reason, setReason] = useState('')
  const waiting = queue.filter(q => q.state === 'waiting').map(q => byId.get(q.player_id)).filter(Boolean) as PlayerRow[]
  const toggle = (id: string) => {
    if (a.includes(id)) { setA(a.filter(x => x !== id)); setB(b.length < 2 ? [...b, id] : b); return }
    if (b.includes(id)) { setB(b.filter(x => x !== id)); return }
    if (a.length < 2) setA([...a, id]); else if (b.length < 2) setB([...b, id])
  }
  const save = async () => {
    const r = await run('manualProposal', { session_id: sessionId, team_a: a, team_b: b, reason: reason.trim().length >= 3 ? reason.trim() : 'Changed by hand', format }, { success: 'Teams set. Start them on a free court.' })
    if (r) { setA([]); setB([]); setReason(''); onClose() }
  }
  return (
    <Sheet open={open} onClose={onClose} title={changing ? 'Change players' : 'Pick teams by hand'}
      footer={<Button className="flex-1" busy={pending} disabled={a.length !== 2 || b.length !== 2 } onClick={save}>Use these teams</Button>}>
      <p className="mb-3 text-sm text-sub">{changing ? 'Tap a name to take them out, then tap who should play instead. ' : ''}Tap a player once for Team A, again for Team B, and once more to remove. Players you skip keep their place.</p>
      <ul className="mb-4 divide-y divide-line">
        {waiting.map(p => {
          const t = a.includes(p.id) ? 'A' : b.includes(p.id) ? 'B' : undefined
          return (
            <li key={p.id}>
              <button type="button" onClick={() => toggle(p.id)} aria-pressed={!!t} className="flex min-h-12 w-full items-center gap-3 py-1.5 text-left">
                <Avatar name={p.display_name} photo={p.photo_key} team={t} size={30} />
                <span className="flex-1">{p.display_name}</span>
                {t && <span className={`rounded-[4px] px-2 py-0.5 text-xs font-bold ${t === 'A' ? 'bg-team-a text-team-a-ink' : 'bg-team-b text-team-b-ink'}`}>Team {t}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      <Field label="Reason (optional)" hint="Kept in the club log, for example: lesson pairing."><Input value={reason} onChange={e => setReason(e.target.value)} maxLength={200} /></Field>
    </Sheet>
  )
}
