import { useState } from 'react'
import { HandHeart, PencilLine, RotateCcw, Trophy } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { FORMAT_LABEL } from '@/domain/types'
import { can, useAuth, useClub, useOp } from '@/lib/session'
import { KudosPicker } from '@/components/Kudos'
import { minutes, when } from '@/lib/format'
import { Avatar, Button, Field, Input, Sheet } from '@/components/ui'
import { isGameComplete } from '@/domain/scoring'
import { partsOf, type MatchRow, type PlayerRow } from '@/lib/model'
import type { PointPart } from '@/domain/elo'

/** One finished game: full names, the score, and each player's rating change. */
export function GameSheet({ m, players, byId, tz, onClose, reopen }: { m: MatchRow; players: { player_id: string; team: 'A' | 'B'; rating_before: number; rating_after: number | null; rating_delta: number | null; rating_parts?: string | null; star_delta?: number }[]
  byId: Map<string, PlayerRow>; tz?: string; onClose: () => void; reopen?: boolean }) {
  const cancelled = m.status === 'cancelled'
  const { auth } = useAuth()
  const admin = can(auth?.role, 'admin')
  const staff = can(auth?.role, 'scorer')
  const [fix, setFix] = useState(false)
  const took = m.ended_at && m.ended_at - (m.started_at ?? m.assigned_at) >= 60_000 ? minutes(m.ended_at - (m.started_at ?? m.assigned_at)) : null
  return (
    <Sheet open onClose={onClose} title={cancelled ? 'Cancelled game' : 'Game result'}>
      <p className="text-xs text-sub">{when(m.ended_at ?? m.assigned_at, tz)}{m.court_name ? ` · ${m.court_name}` : ''}{took ? ` · ${took}` : ''}</p>
      <p className="mb-3 text-xs text-mute">{FORMAT_LABEL[m.format]} · {m.ranked ? 'Ranked' : 'Casual'} · To {m.target_points}{m.session_title ? ` · ${m.session_title}` : ''}</p>
      <div className="space-y-2">
        {(['A', 'B'] as const).map(t => {
          const won = m.winning_team === t
          return (
            <section key={t} className={`rounded-[var(--radius-btn)] border px-3 py-2 ${t === 'A' ? 'border-team-a-line bg-team-a/60' : 'border-team-b-line bg-team-b/60'} ${won ? 'ring-1 ring-lime/50' : ''}`}>
              <div className="mb-1 flex items-center gap-2">
                <span className={`flex-1 text-[0.625rem] font-bold uppercase tracking-[.14em] ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</span>
                {won && <span className="flex items-center gap-1 text-[0.6875rem] font-bold uppercase tracking-wider text-lime"><Trophy size={12} />Won</span>}
                {!cancelled && <span className={`display tnum text-[1.5rem] leading-none ${won ? 'text-lime' : ''}`}>{t === 'A' ? m.score_a : m.score_b}</span>}
              </div>
              <ul>
                {players.filter(x => x.team === t).map(x => {
                  const p = byId.get(x.player_id)
                  const parts = m.ranked ? partsOf(x) : []
                  return (
                    <li key={x.player_id} className="flex flex-wrap items-center gap-x-2 py-1">
                      <Avatar name={p?.display_name ?? '?'} photo={p?.photo_key} team={t} size={28} />
                      <span className="min-w-0 flex-1 text-sm font-medium">{p?.display_name ?? 'Former player'}</span>
                      {m.ranked && x.star_delta != null && (
                        <span className={`tnum rounded-full px-1.5 py-0.5 text-[0.6875rem] font-bold ${x.star_delta > 0 ? 'bg-[#E0A82E]/15 text-[#B07D10] dark:text-[#F2C14E]' : x.star_delta < 0 ? 'bg-err/10 text-err' : 'bg-ink/5 text-sub'}`}
                          title={x.star_delta === 0 ? 'Close loss, star kept' : undefined}>{x.star_delta > 0 ? `+${x.star_delta}` : x.star_delta < 0 ? '−1' : '0'} ★</span>
                      )}
                      {m.ranked && x.star_delta != null && <span className="w-full pl-9 text-[0.6875rem] text-sub">{starReason(x.star_delta, parts)}</span>}
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
      {!cancelled && m.status === 'completed' && <GiveKudos m={m} ids={[...players].sort((a, b) => a.team.localeCompare(b.team)).map(x => x.player_id)} byId={byId} />}
      {cancelled && m.cancel_reason && <p className="mt-3 text-sm text-sub">Reason: {m.cancel_reason}</p>}
      {!cancelled && m.override_reason && <p className="mt-3 flex items-start gap-1.5 text-sm text-sub"><PencilLine size={15} className="mt-0.5 shrink-0 text-lime" />An admin fixed this score: {m.override_reason}</p>}
      {!m.ranked && !cancelled && <p className="mt-3 text-xs text-mute">Casual games do not change ratings.</p>}
      {!cancelled && m.status === 'completed' && (admin
        ? (fix ? <FixScore m={m} onDone={() => setFix(false)} /> : <Button variant="secondary" size="sm" className="mt-3" onClick={() => setFix(true)}><PencilLine size={15} />Fix score</Button>)
        : <p className="mt-3 text-xs text-mute">This score is locked. Ask an admin if it is wrong.</p>)}
      {!cancelled && m.status === 'completed' && reopen && staff && !fix && <UndoFinish m={m} onDone={onClose} inline={admin} />}
    </Sheet>
  )
}

/** Under a finished game: tap a player, then tap what they did well. */
function GiveKudos({ m, ids, byId }: { m: MatchRow; ids: string[]; byId: Map<string, PlayerRow> }) {
  const me = useClub().data?.me.player_id ?? null
  const others = ids.filter(id => id !== me && byId.has(id))
  const [pick, setPick] = useState<string | null>(null)
  if (!others.length) return null
  const p = pick ? byId.get(pick) : undefined
  return (
    <section className="mt-3 rounded-[var(--radius-btn)] border border-line p-3" aria-label="Give kudos">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold"><HandHeart size={16} className="text-lime" aria-hidden />Give kudos</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {others.map(id => {
          const x = byId.get(id)!
          return (
            <button key={id} type="button" aria-pressed={pick === id} onClick={() => setPick(pick === id ? null : id)}
              className={`flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-sm font-medium transition ${pick === id ? 'border-lime bg-lime/10' : 'border-line bg-elev hover:border-ink/30'}`}>
              <Avatar name={x.display_name} photo={x.photo_key} size={28} zoom={false} />{x.display_name.split(' ')[0]}
            </button>
          )
        })}
      </div>
      {p && <div className="claim-in mt-1"><KudosPicker key={p.id} playerId={p.id} name={p.display_name} matchId={m.id} /></div>}
    </section>
  )
}

/** Put a game saved by mistake back on its court, with the same score. The ratings it moved go back. */
function UndoFinish({ m, onDone, inline }: { m: MatchRow; onDone: () => void; inline?: boolean }) {
  const { run, pendingName } = useOp()
  const [ask, setAsk] = useState(false)
  if (!ask) return <Button variant="secondary" size="sm" className={`mt-3 ${inline ? 'ml-2' : ''}`} onClick={() => setAsk(true)}><RotateCcw size={15} />Undo finish</Button>
  const go = async () => {
    const r = await run('undoFinish', { match_id: m.id }, { success: `The game is back on ${m.court_name ?? 'its court'} at ${m.score_a}–${m.score_b}.` })
    if (r) onDone()
  }
  return (
    <div className="claim-in card mt-3 space-y-2 p-3">
      <p className="text-sm font-semibold">Put this game back on court?</p>
      <p className="text-xs text-sub">It goes back to {m.court_name ?? 'its court'} at {m.score_a}–{m.score_b}, so the players can keep playing. The rating change from this game is taken back.</p>
      <div className="flex gap-2 pt-1">
        <Button variant="ghost" className="flex-1" onClick={() => setAsk(false)}>Keep it finished</Button>
        <Button className="flex-1" busy={pendingName === 'undoFinish'} onClick={go}>Undo finish</Button>
      </div>
    </div>
  )
}

/** Admins fix a locked score. Ratings move to match the new result, and the change is kept in the club log. */
function FixScore({ m, onDone }: { m: MatchRow; onDone: () => void }) {
  const { run, pendingName } = useOp()
  const qc = useQueryClient()
  const [a, setA] = useState(String(m.score_a)), [b, setB] = useState(String(m.score_b)), [reason, setReason] = useState('')
  const na = Number(a), nb = Number(b)
  const okScore = a !== '' && b !== '' && isGameComplete(na, nb, m.target_points) && (na !== m.score_a || nb !== m.score_b)
  const save = async () => {
    const r = await run('correctResult', { match_id: m.id, score_a: na, score_b: nb, reason: reason.trim() }, { success: 'Score fixed. Ratings updated.' })
    if (r) { await qc.invalidateQueries({ queryKey: ['results'] }); onDone() }
  }
  return (
    <div className="claim-in card mt-3 space-y-2 p-3">
      <p className="text-sm font-semibold">Fix the score</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Team A"><Input inputMode="numeric" value={a} onChange={e => setA(e.target.value.replace(/\D/g, '').slice(0, 2))} /></Field>
        <Field label="Team B"><Input inputMode="numeric" value={b} onChange={e => setB(e.target.value.replace(/\D/g, '').slice(0, 2))} /></Field>
      </div>
      <Field label="Reason" hint="Kept in the club log."><Input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder="For example: teams were swapped" /></Field>
      {a !== '' && b !== '' && !isGameComplete(na, nb, m.target_points) && <p className="text-xs text-err">That is not a finished score. Play to {m.target_points}, win by 2.</p>}
      <div className="flex gap-2 pt-1">
        <Button variant="ghost" className="flex-1" onClick={onDone}>Keep it</Button>
        <Button className="flex-1" disabled={!okScore || reason.trim().length < 3} busy={pendingName === 'correctResult'} onClick={save}>Save fix</Button>
      </div>
    </div>
  )
}

/** Why a game gave or took stars, in plain words. The skill rating behind it stays hidden, like a game's MMR. */
function starReason(d: number, parts: PointPart[]) {
  const upset = parts.some(p => p.k === 'upset')
  if (d >= 2 || (d > 0 && upset)) return 'Win +1 ★ · Beat a stronger pair +1 ★'
  if (d > 0) return 'Win +1 ★'
  if (d === 0) return 'Lost by 2, star kept'
  return 'Loss −1 ★'
}
