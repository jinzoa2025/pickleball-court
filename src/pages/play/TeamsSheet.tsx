import { useEffect, useState } from 'react'
import { MODE_LABEL, type CompetitionMode } from '@/domain/types'
import { useOp } from '@/lib/session'
import { Button, Field, Segmented, Select, Sheet, Toggle } from '@/components/ui'

const MODES = Object.keys(MODE_LABEL) as CompetitionMode[]
export const MODE_HINT: Record<CompetitionMode, string> = {
  pure_random: 'Teams are split at random. Skill is ignored.',
  balanced: 'Teams are split so both sides are close in skill, and partners rotate.',
  competitive: 'Closest possible teams. Skill matters most.',
}

interface Props { open: boolean; onClose: () => void; sessionId: string; mode: CompetitionMode; winners: boolean; keepTeams: boolean; autoDraw: boolean }

/** How teams are made, changed while the session runs. Winners vs winners lives here too. */
export function TeamsSheet({ open, onClose, sessionId, mode, winners, keepTeams, autoDraw }: Props) {
  const { run, pendingName } = useOp()
  const [m, setM] = useState(mode), [w, setW] = useState(winners), [k, setK] = useState(keepTeams), [ad, setAd] = useState(autoDraw)
  useEffect(() => { if (open) { setM(mode); setW(winners); setK(keepTeams); setAd(autoDraw) } }, [open, mode, winners, keepTeams, autoDraw])
  const same = m === mode && w === winners && k === keepTeams && ad === autoDraw
  const save = async () => {
    const ok = await run('updateSession', { session_id: sessionId, mode: m, winners: w, keep_teams: k, auto_draw: ad },
      { success: ad && !autoDraw ? 'Saved. Open courts now get their next game by themselves.' : w ? 'Saved. Winners now play winners.' : 'Saved. New draws use it.' })
    if (ok) onClose()
  }
  return (
    <Sheet open={open} onClose={onClose} title="How teams are made"
      footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button className="flex-1" busy={pendingName === 'updateSession'} disabled={same} onClick={save}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Teams" hint={MODE_HINT[m]}>
          <Select value={m} onChange={e => setM(e.target.value as CompetitionMode)}>{MODES.map(x => <option key={x} value={x}>{MODE_LABEL[x]}</option>)}</Select>
        </Field>
        <WinnersToggles winners={w} keepTeams={k} onWinners={setW} onKeepTeams={setK} />
        <AutoDrawChoice value={ad} onChange={setAd} />
        <p className="text-sm text-sub">Teams already drawn are drawn again with the new choice.</p>
      </div>
    </Sheet>
  )
}

export function WinnersToggles({ winners, keepTeams, onWinners, onKeepTeams }: { winners: boolean; keepTeams: boolean; onWinners: (v: boolean) => void; onKeepTeams: (v: boolean) => void }) {
  return (
    <div className="space-y-1">
      <Toggle checked={winners} onChange={onWinners} label="Winners vs winners"
        hint="After a game, winners play the winners of another court, and losers play losers. Players who have not played yet can join either side." />
      {winners && <div className="border-l-2 border-lime/50 pl-3">
        <Toggle checked={keepTeams} onChange={onKeepTeams} label="Winning partners stay together"
          hint={keepTeams ? 'The two who won together stay one team in the next game.' : 'The four winners get new partners.'} />
      </div>}
    </div>
  )
}

/** Manual: an organizer taps Draw teams and Start. Auto: a court that opens gets its next game at once. */
export function AutoDrawChoice({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field label="When a court opens" hint={value
      ? 'The next game starts on that court by itself, drawn the same fair way as the Draw teams button. A court with a rule (like Beginners or Women’s) only takes players who fit it. You can still swap a player or cancel the game.'
      : 'An organizer taps Draw teams, then Start on a court. Same as now.'}>
      <Segmented label="When a court opens" value={value ? 'auto' : 'manual'} onChange={v => onChange(v === 'auto')}
        options={[{ value: 'manual', label: 'Manual draw' }, { value: 'auto', label: 'Auto draw' }]} />
    </Field>
  )
}
