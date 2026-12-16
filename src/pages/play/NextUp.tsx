import { useState } from 'react'
import { HelpCircle, Shuffle, Sparkles } from 'lucide-react'
import { FORMAT_LABEL, MODE_LABEL, type MatchFormat } from '@/domain/types'
import type { PlayerRow, ProposalRow, SessionCourtRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { minutes } from '@/lib/format'
import { Avatar, Button, DivisionBadge, Select, Sheet } from '@/components/ui'
import { asset } from '@/lib/format'

const FORMATS: MatchFormat[] = ['open', 'mixed', 'mens', 'womens', 'gender_separated']

interface Props {
  sessionId: string; proposal: ProposalRow | null; byId: Map<string, PlayerRow>; freeCourts: SessionCourtRow[]
  waiting: number; defaultFormat: MatchFormat; canScore: boolean; onManual: () => void
}

export function NextUp({ sessionId, proposal, byId, freeCourts, waiting, defaultFormat, canScore, onManual }: Props) {
  const { run, pendingName } = useOp()
  const [format, setFormat] = useState<MatchFormat>(defaultFormat)
  const [why, setWhy] = useState(false)
  const draw = (reshuffle = false) => run('generateProposal', { session_id: sessionId, format, reshuffle }, { quiet: false })
  const assign = (scId: string) => run('assignMatch', { proposal_id: proposal!.id, session_court_id: scId }, { success: 'Match is on court. Call the players.' })

  if (!proposal) {
    return (
      <section className="card relative overflow-hidden p-4" aria-label="Next match">
        <img src={asset('images/paddle.webp')} alt="" className="pointer-events-none absolute -right-10 -top-8 h-44 w-44 rotate-12 opacity-25" />
        <div className="eyebrow">Next up</div>
        <h2 className="display mt-1 text-[1.625rem]">{waiting >= 4 ? 'Ready to draw' : 'Need more players'}</h2>
        <p className="mt-1 max-w-sm text-sm text-sub">
          {waiting >= 4 ? `${waiting} players are waiting. PickleHub picks the four who have waited longest, then splits them into fair teams.`
            : `${waiting} waiting. Check in at least ${4 - waiting} more to start a match.`}
        </p>
        {canScore && (
          <div className="relative mt-4 flex flex-wrap items-end gap-2">
            <label className="min-w-[180px] flex-1"><span className="sr-only">Format</span>
              <Select value={format} onChange={e => setFormat(e.target.value as MatchFormat)}>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</Select>
            </label>
            <Button disabled={waiting < 4} busy={pendingName === 'generateProposal'} onClick={() => draw()}><Sparkles size={18} />Draw teams</Button>
            <Button variant="ghost" size="sm" disabled={waiting < 4} onClick={onManual}>Pick by hand</Button>
          </div>
        )}
      </section>
    )
  }

  const ex = proposal.explanation
  const team = (ids: string[]) => ids.map(id => byId.get(id)).filter(Boolean) as PlayerRow[]
  const winA = Math.round((ex.chosen?.win_prob_a ?? 0.5) * 100)
  return (
    <section className="card relative overflow-hidden border-lime/40 p-4 shadow-[var(--shadow-glow)]" aria-label="Next match">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="eyebrow">Next up · {FORMAT_LABEL[proposal.format]}</div>
          <h2 className="display mt-1 text-[1.625rem]">{proposal.override_reason ? 'Teams picked by hand' : 'Fair teams drawn'}</h2>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setWhy(true)}><HelpCircle size={16} />Why these teams?</Button>
      </div>
      <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
        {(['A', 'B'] as const).map((t, i) => (
          <div key={t} className={`rounded-[var(--radius-btn)] border p-2.5 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'}`} style={{ order: i * 2 }}>
            <div className={`text-[0.625rem] font-bold uppercase tracking-[.14em] ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</div>
            {team(t === 'A' ? proposal.team_a : proposal.team_b).map(p => (
              <div key={p.id} className="flex items-center gap-2 py-1">
                <Avatar name={p.display_name} photo={p.photo_key} team={t} size={26} />
                <span className="min-w-0 flex-1 truncate text-[0.875rem] font-medium">{p.display_name}</span>
                <DivisionBadge rating={p.current_rating} size="sm" />
              </div>
            ))}
          </div>
        ))}
        <div className="display flex items-center text-[1.125rem] text-mute" style={{ order: 1 }}>VS</div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-xs text-sub">
        <span className="tnum w-9 text-right">{winA}%</span>
        <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-team-b" aria-label={`Team A has a ${winA}% chance to win`}><div className="bg-team-a-ink/80" style={{ width: `${winA}%` }} /></div>
        <span className="tnum w-9">{100 - winA}%</span>
      </div>
      {canScore && (
        <div className="mt-4 flex flex-wrap gap-2">
          {freeCourts.length ? freeCourts.map(c => (
            <Button key={c.id} busy={pendingName === 'assignMatch'} onClick={() => assign(c.id)}>Start on {c.name}</Button>
          )) : <p className="flex-1 self-center text-sm text-sub">All courts are busy. These teams wait {minutes(Math.max(0, proposal.expires_at - Date.now()))} before they need a fresh draw.</p>}
          <Button variant="secondary" busy={pendingName === 'generateProposal'} onClick={() => draw(true)}><Shuffle size={17} />Reshuffle</Button>
        </div>
      )}

      <Sheet open={why} onClose={() => setWhy(false)} title="Why these teams?" wide>
        <div className="space-y-4 text-sm">
          <p className="text-sub">{ex.algorithm === 'manual' ? `Picked by hand. Reason: ${proposal.override_reason ?? '—'}` : `${MODE_LABEL[ex.mode]}. ${ex.rule ?? 'Players who waited longest play first.'}`}</p>
          <div className="card divide-y divide-line">
            {(ex.players ?? []).map(p => (
              <div key={p.id} className="flex items-center gap-3 px-3 py-2">
                <Avatar name={p.name} size={28} />
                <span className="min-w-0 flex-1 truncate">{p.name}{p.mandatory && <span className="ml-2 rounded-[4px] bg-lime/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-lime">Must play</span>}</span>
                <span className="tnum text-xs text-sub">waited {minutes(p.waited_seconds * 1000)} · {p.games_played} games · {p.rating}</span>
              </div>
            ))}
          </div>
          {ex.chosen && ex.algorithm !== 'manual' && (
            <dl className="grid grid-cols-2 gap-2">
              {[
                ['Team A average', Math.round(ex.chosen.avg_a)], ['Team B average', Math.round(ex.chosen.avg_b)],
                ['Rating gap', Math.round(ex.chosen.gap)], ['Splits compared', ex.candidates],
                ['Repeat partners', ex.chosen.partner_repeats], ['Repeat opponents', ex.chosen.opponent_repeats],
              ].map(([k, v]) => <div key={k} className="card px-3 py-2"><dt className="text-xs text-sub">{k}</dt><dd className="tnum text-lg font-semibold">{v}</dd></div>)}
            </dl>
          )}
          {!!proposal.explanation.bypassed?.length && (
            <p className="text-sub">Waiting one more game: {proposal.explanation.bypassed.map(id => byId.get(id)?.display_name ?? 'a player').join(', ')}. They play first next time.</p>
          )}
          <p className="text-xs text-mute">Draw #{ex.seed} · {proposal.explanation.algorithm}</p>
        </div>
      </Sheet>
    </section>
  )
}
