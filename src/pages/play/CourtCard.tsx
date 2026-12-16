import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Minus, MoreHorizontal, Plus, Power } from 'lucide-react'
import { isGameComplete, scoreStatus } from '@/domain/scoring'
import { FORMAT_LABEL } from '@/domain/types'
import type { ClubState, MatchRow, PlayerRow, SessionCourtRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { minutes, shortName } from '@/lib/format'
import { Avatar, Button, Field, IconButton, Input, Sheet } from '@/components/ui'
import { confetti } from '@/components/Confetti'

interface Props {
  court: SessionCourtRow; match: MatchRow | null; teams: { A: PlayerRow[]; B: PlayerRow[] }
  canScore: boolean; now: number; onPlaceHere?: () => void; placing?: boolean
}

export function CourtCard({ court, match, teams, canScore, now, onPlaceHere, placing }: Props) {
  const { run } = useOp()
  const qc = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const ref = useRef<HTMLElement>(null)
  const [menu, setMenu] = useState(false)
  const [cancel, setCancel] = useState(false)
  const [reason, setReason] = useState('')
  const off = !court.available

  const point = async (team: 'A' | 'B', delta: 1 | -1) => {
    if (!match || busy) return
    setBusy(team + delta)
    const r = await run<{ score_a: number; score_b: number; version: number; status: MatchRow['status'] }>('recordScore', { match_id: match.id, team, delta, expected_version: match.version })
    if (r) qc.setQueriesData<ClubState>({ queryKey: ['state'] }, s => s?.live ? { ...s, live: { ...s.live, matches: s.live.matches.map(m => m.id === match.id ? { ...m, ...r } : m) } } : s)
    setBusy(null)
  }
  const finish = async () => {
    if (!match) return
    setBusy('save')
    const box = ref.current?.getBoundingClientRect()
    const ok = await run('finalizeMatch', { match_id: match.id, expected_version: match.version }, { success: `${court.name} result saved.` })
    setBusy(null)
    if (ok && box) confetti({ x: (box.left + box.width / 2) / innerWidth, y: (box.top + box.height / 3) / innerHeight, count: 90 })
  }

  const done = match ? isGameComplete(match.score_a, match.score_b, match.target_points) : false
  const lead = match ? (match.score_a > match.score_b ? 'A' : match.score_b > match.score_a ? 'B' : null) : null

  return (
    <article ref={ref} className={`card relative overflow-hidden ${match ? 'shadow-[var(--shadow-glow)]' : ''} ${off ? 'opacity-60' : ''}`} aria-label={court.name}>
      <header className="flex items-center gap-2 border-b border-line px-3.5 py-2">
        <h3 className="display flex-1 text-[1.1875rem]">{court.name}</h3>
        {match ? (
          <span className="flex items-center gap-1.5 text-[0.6875rem] font-bold uppercase tracking-wider text-lime">
            <span className="live-dot size-1.5 rounded-full bg-lime" />{match.status === 'assigned' ? 'Starting' : 'Live'} · {minutes(now - (match.started_at ?? match.assigned_at))}
          </span>
        ) : <span className="text-[0.6875rem] font-bold uppercase tracking-wider text-sub">{off ? 'Closed' : 'Open'}</span>}
        {canScore && <IconButton label={`${court.name} options`} className="-mr-2 size-9" onClick={() => setMenu(true)}><MoreHorizontal size={18} /></IconButton>}
      </header>

      {match ? (
        <div className="p-3">
          <div className="mb-2 flex flex-wrap gap-x-2 text-[0.6875rem] uppercase tracking-wider text-mute">
            <span>{FORMAT_LABEL[match.format]}</span><span>·</span><span>{match.ranked ? 'Ranked' : 'Casual'}</span><span>·</span><span>To {match.target_points}</span>
          </div>
          {(['A', 'B'] as const).map(t => {
            const score = t === 'A' ? match.score_a : match.score_b
            return (
              <div key={t} className={`mb-2 flex items-center gap-2 rounded-[var(--radius-btn)] border px-2.5 py-2 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'} ${lead === t ? 'ring-1 ring-lime/50' : ''}`}>
                <div className="min-w-0 flex-1">
                  <div className={`text-[0.625rem] font-bold uppercase tracking-[.14em] ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</div>
                  {teams[t].map(p => (
                    <div key={p.id} className="flex items-center gap-2 py-0.5"><Avatar name={p.display_name} photo={p.photo_key} team={t} size={22} /><span className="truncate text-[0.875rem] font-medium">{shortName(p.display_name)}</span></div>
                  ))}
                </div>
                {canScore && (
                  <button aria-label={`Take a point from Team ${t}`} disabled={!!busy || score === 0} onClick={() => point(t, -1)}
                    className="flex size-11 items-center justify-center rounded-[var(--radius-btn)] bg-ink/8 text-sub disabled:opacity-30"><Minus size={18} /></button>
                )}
                <output aria-label={`Team ${t} score`} className="display tnum w-[58px] text-center text-[2.75rem] leading-none"><span key={score} className={score ? 'score-pop' : ''}>{score}</span></output>
                {canScore && (
                  <button aria-label={`Point to Team ${t}`} disabled={!!busy || done} onClick={() => point(t, 1)}
                    className="score-pop flex size-12 items-center justify-center rounded-[var(--radius-btn)] bg-lime text-on-lime disabled:opacity-30"><Plus size={22} strokeWidth={2.6} /></button>
                )}
              </div>
            )
          })}
          <div className="flex items-center gap-2 pt-1">
            <p className={`flex-1 text-[0.8125rem] ${done ? 'font-semibold text-lime' : 'text-sub'}`}>{scoreStatus(match.score_a, match.score_b, match.target_points)}</p>
            {canScore && done && <Button size="sm" busy={busy === 'save'} onClick={finish}><Check size={16} />Save result</Button>}
          </div>
        </div>
      ) : (
        <div className="flex min-h-[148px] flex-col items-center justify-center gap-3 p-4 text-center">
          <div className="relative h-14 w-24 rounded-[3px] border-2 border-line">
            <div className="absolute inset-y-0 left-1/2 w-px bg-line" /><div className="absolute inset-x-0 top-1/2 h-px bg-line" />
          </div>
          <p className="text-sm text-sub">{off ? 'This court is closed for now.' : 'Waiting for the next match.'}</p>
          {onPlaceHere && !off && <Button size="sm" busy={placing} onClick={onPlaceHere}>Put next match here</Button>}
        </div>
      )}

      <Sheet open={menu} onClose={() => setMenu(false)} title={court.name}>
        <div className="space-y-2">
          {match && <Button variant="danger" className="w-full" onClick={() => { setMenu(false); setCancel(true) }}><Ban size={17} />Cancel this match</Button>}
          {!match && (
            <Button variant="secondary" className="w-full" onClick={async () => { setMenu(false); await run('setCourtAvailable', { session_court_id: court.id, available: !court.available }, { success: court.available ? `${court.name} closed.` : `${court.name} open.` }) }}>
              <Power size={17} />{court.available ? 'Close this court' : 'Open this court'}
            </Button>
          )}
          {match && <p className="text-xs text-mute">Players go back to the queue in their old places. Cancelled games never count for ratings.</p>}
        </div>
      </Sheet>

      <Sheet open={cancel} onClose={() => setCancel(false)} title="Cancel match"
        footer={<><Button variant="ghost" className="flex-1" onClick={() => setCancel(false)}>Keep playing</Button>
          <Button variant="danger" className="flex-1" busy={busy === 'cancel'} disabled={reason.trim().length < 3}
            onClick={async () => { setBusy('cancel'); const r = await run('cancelMatch', { match_id: match!.id, reason: reason.trim() }, { success: 'Match cancelled. Players are back in the queue.' }); setBusy(null); if (r) { setCancel(false); setReason('') } }}>Cancel match</Button></>}>
        <Field label="Reason" hint="Kept in the club log.">
          <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="For example: wrong players called" maxLength={200} />
        </Field>
      </Sheet>
    </article>
  )
}
