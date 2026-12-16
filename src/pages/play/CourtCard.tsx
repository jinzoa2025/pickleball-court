import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, Ban, Check, Minus, MoreHorizontal, Plus, Power, Repeat2, UserRoundCog } from 'lucide-react'
import { applyPoint, isGameComplete, scoreStatus } from '@/domain/scoring'
import { scoreCall, serveLost, serveOf, type Serve } from '@/domain/serve'
import { FORMAT_LABEL } from '@/domain/types'
import type { ClubState, MatchRow, PlayerRow, SessionCourtRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { minutes } from '@/lib/format'
import { Avatar, Button, Field, IconButton, Input, Segmented, Sheet } from '@/components/ui'
import { PickleBall } from '@/components/PickleBall'
import { confetti } from '@/components/Confetti'

interface Props {
  court: SessionCourtRow; match: MatchRow | null; teams: { A: PlayerRow[]; B: PlayerRow[] }
  canScore: boolean; now: number; onPlaceHere?: () => void; placing?: boolean
  /** saved serve for this game, from the session */
  serveSaved?: unknown
  /** players waiting in the queue, to swap onto this court before the first point */
  waitingPlayers?: PlayerRow[]
}

type Step = { k: 'pt'; team: 'A' | 'B'; delta: 1 | -1 } | { k: 'lost' }
type Reply = { score_a: number; score_b: number; version: number; status: MatchRow['status']; serve?: Serve }

export function CourtCard({ court, match, teams, canScore, now, onPlaceHere, placing, serveSaved, waitingPlayers = [] }: Props) {
  const { run } = useOp()
  const qc = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const ref = useRef<HTMLElement>(null)
  const [menu, setMenu] = useState(false)
  const [cancel, setCancel] = useState(false)
  const [reason, setReason] = useState('')
  const [swap, setSwap] = useState<{ out?: PlayerRow } | null>(null)
  const off = !court.available
  // a short glow when a new match lands on this court; scroll to it when this device started it
  const [arrive, setArrive] = useState(0)
  const seen = useRef(match?.id)
  useEffect(() => {
    if (match?.id && seen.current !== match.id) setArrive(a => a + 1)
    seen.current = match?.id
  }, [match?.id])
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent).detail === court.id) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
    window.addEventListener('ph:court-started', on)
    return () => window.removeEventListener('ph:court-started', on)
  }, [court.id])

  // Score taps show at once. Each tap is saved in order in the background, so fast taps all count.
  // The shown score belongs to one match id, so a new game never starts with the last game's score.
  const [opt, setOpt] = useState<{ id: string; a: number; b: number; v: number; serve: Serve } | null>(null)
  const [tap, setTap] = useState({ A: 0, B: 0 })
  const queue = useRef<Step[]>([])
  const sending = useRef(false)
  const ver = useRef(0)
  useEffect(() => { setOpt(null); setTap({ A: 0, B: 0 }) }, [match?.id])
  const ids = { A: teams.A.map(p => p.id), B: teams.B.map(p => p.id) }
  const view = match && opt && opt.id === match.id && opt.v > match.version ? opt : null
  const serve: Serve | null = match && ids.A.length === 2 && ids.B.length === 2 ? (view?.serve ?? serveOf(serveSaved, ids)) : null
  const tracking = !!serve && !serve.off
  const flush = async (id: string) => {
    if (sending.current) return
    sending.current = true
    while (queue.current.length) {
      const step = queue.current[0]
      const r = step.k === 'pt'
        ? await run<Reply>('recordScore', { match_id: id, team: step.team, delta: step.delta, expected_version: ver.current }, { fresh: false })
        : await run<Reply>('setServe', { match_id: id, action: 'lost', expected_version: ver.current }, { fresh: false })
      if (!r) { queue.current = []; setOpt(null); void qc.invalidateQueries({ queryKey: ['state'] }); break }
      queue.current.shift()
      ver.current = r.version
      qc.setQueriesData<ClubState>({ queryKey: ['state'] }, s => {
        if (!s?.live) return s
        const matches = s.live.matches.map(m => m.id === id && m.version < r.version ? { ...m, score_a: r.score_a, score_b: r.score_b, version: r.version, status: r.status } : m)
        const cfg = r.serve ? { ...s.live.session.config, serve: { ...(s.live.session.config.serve as Record<string, unknown> | undefined), [id]: r.serve } } : s.live.session.config
        return { ...s, live: { ...s.live, matches, session: { ...s.live.session, config: cfg } } }
      })
    }
    sending.current = false
  }
  const base = () => view ?? { id: match!.id, a: match!.score_a, b: match!.score_b, v: match!.version, serve: serve! }
  const push = (step: Step, next: { a: number; b: number; serve: Serve }, team: 'A' | 'B') => {
    if (!sending.current && !queue.current.length) ver.current = match!.version
    navigator.vibrate?.(8)
    setTap(t => ({ ...t, [team]: t[team] + 1 }))
    setOpt({ id: match!.id, ...next, v: base().v + 1 })
    queue.current.push(step)
    void flush(match!.id)
  }
  const point = (team: 'A' | 'B', delta: 1 | -1) => {
    if (!match) return
    const b = base()
    const r = applyPoint(b.a, b.b, match.target_points, team, delta)
    if (!r.ok) return
    push({ k: 'pt', team, delta }, { a: r.a!, b: r.b!, serve: b.serve }, team)
  }
  /** the team that was receiving won the rally: no point, the serve moves on */
  const rally = (team: 'A' | 'B') => {
    if (!match || !serve) return
    const b = base()
    if (isGameComplete(b.a, b.b, match.target_points)) return
    push({ k: 'lost' }, { a: b.a, b: b.b, serve: serveLost(b.serve, ids, b.a, b.b) }, team)
  }
  const finish = async () => {
    if (!match) return
    setBusy('save')
    const box = ref.current?.getBoundingClientRect()
    const ok = await run('finalizeMatch', { match_id: match.id, expected_version: match.version }, { success: `${court.name} result saved.` })
    setBusy(null)
    if (ok && box) confetti({ x: (box.left + box.width / 2) / innerWidth, y: (box.top + box.height / 3) / innerHeight, count: 90 })
  }

  const sa = view ? view.a : match?.score_a ?? 0, sb = view ? view.b : match?.score_b ?? 0
  const saving = !!view
  const done = match ? isGameComplete(sa, sb, match.target_points) : false
  const lead = sa > sb ? 'A' : sb > sa ? 'B' : null

  return (
    <article ref={ref} key={arrive} className={`card relative overflow-hidden ${arrive ? 'court-arrive' : ''} ${match ? 'shadow-[var(--shadow-glow)]' : ''} ${off ? 'opacity-60' : ''}`} aria-label={court.name}>
      <header className="flex items-center gap-2 border-b border-line px-3 py-1.5 sm:px-3.5 sm:py-2">
        <h3 className="display flex-1 text-[1.1875rem]">{court.name}</h3>
        {match ? (
          <span className="flex items-center gap-1.5 text-[0.6875rem] font-bold uppercase tracking-wider text-lime">
            <span className="live-dot size-1.5 rounded-full bg-lime" />{match.status === 'assigned' ? 'Starting' : 'Live'} · {minutes(now - (match.started_at ?? match.assigned_at))}
          </span>
        ) : <span className="text-[0.6875rem] font-bold uppercase tracking-wider text-sub">{off ? 'Closed' : 'Open'}</span>}
        {canScore && <IconButton label={`${court.name} options`} className="-mr-2 size-9" onClick={() => setMenu(true)}><MoreHorizontal size={18} /></IconButton>}
      </header>

      {match ? (
        <div className="p-2.5 sm:p-3">
          <div className="mb-1.5 flex flex-wrap gap-x-2 text-[0.6875rem] uppercase tracking-wider text-mute">
            <span>{FORMAT_LABEL[match.format]}</span><span>·</span><span>{match.ranked ? 'Ranked' : 'Casual'}</span><span>·</span><span>To {match.target_points}</span>
          </div>
          {(['A', 'B'] as const).map(t => {
            const score = t === 'A' ? sa : sb
            return (
              <div key={t} className={`mb-1.5 flex items-center gap-2 rounded-[var(--radius-btn)] border px-2.5 py-1.5 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'} ${lead === t ? 'ring-1 ring-lime/50' : ''}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`text-[0.625rem] font-bold uppercase tracking-[.14em] ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</span>
                    {tracking && serve!.team === t && <span key={`${serve!.team}${serve!.num}`} className="serve-in flex items-center gap-1 rounded-full bg-lime/15 px-1.5 py-px text-[0.5625rem] font-bold uppercase tracking-wider text-lime"><PickleBall size={10} />Serving · {serve!.num === 1 ? '1st' : '2nd'} server</span>}
                  </div>
                  {teams[t].map(p => {
                    const serving = tracking && serve!.player === p.id
                    return (
                      <div key={p.id} className="flex items-center gap-2 py-0.5"><Avatar name={p.display_name} photo={p.photo_key} team={t} size={22} />
                        <span title={p.display_name} className={`min-w-0 truncate text-[0.8125rem] leading-tight sm:text-[0.875rem] ${serving ? 'font-bold' : 'font-medium'}`}>{p.display_name}</span>
                        {serving && <span key={`${serve!.team}${serve!.num}${p.id}`} className="serve-in flex shrink-0 items-center text-lime" title="Serving now" aria-label="Serving now"><PickleBall size={13} /></span>}
                      </div>
                    )
                  })}
                </div>
                {canScore && (
                  <button aria-label={`Take a point from Team ${t}`} disabled={busy === 'save' || score === 0} onClick={() => point(t, -1)}
                    className="tap-press flex size-9 shrink-0 touch-manipulation items-center justify-center rounded-[var(--radius-btn)] bg-ink/8 text-sub disabled:opacity-30"><Minus size={16} /></button>
                )}
                <output aria-label={`Team ${t} score`} className="display tnum w-11 shrink-0 text-center text-[2.25rem] leading-none sm:w-[52px] sm:text-[2.5rem]"><span key={score} className={score ? 'score-pop' : ''}>{score}</span></output>
                {canScore && (tracking && serve!.team !== t ? (
                  <button aria-label={`Team ${t} won the rally. ${serve!.num === 1 ? 'Second server.' : 'Side out.'}`} title={serve!.num === 1 ? 'Won the rally: second server' : 'Won the rally: side out'}
                    disabled={busy === 'save' || done} onClick={() => rally(t)}
                    className="tap-press relative flex size-11 shrink-0 sm:size-12 touch-manipulation flex-col items-center justify-center overflow-hidden rounded-[var(--radius-btn)] border-2 border-lime/60 bg-surf text-lime disabled:opacity-30">
                    {tap[t] > 0 && <span key={tap[t]} aria-hidden className="tap-ring absolute inset-0 rounded-[inherit]" />}
                    <ArrowLeftRight size={17} strokeWidth={2.4} className="relative" />
                    <span className="relative text-[0.5625rem] font-bold uppercase leading-none tracking-wide">{serve!.num === 1 ? '2nd' : 'Side'}</span></button>
                ) : (
                  <button aria-label={`Point to Team ${t}`} disabled={busy === 'save' || done} onClick={() => point(t, 1)}
                    className="tap-press relative flex size-11 shrink-0 sm:size-12 touch-manipulation items-center justify-center overflow-hidden rounded-[var(--radius-btn)] bg-lime text-on-lime disabled:opacity-30">
                    {tap[t] > 0 && <span key={tap[t]} aria-hidden className="tap-ring absolute inset-0 rounded-[inherit]" />}
                    <Plus size={22} strokeWidth={2.6} className="relative" /></button>
                ))}
              </div>
            )
          })}
          {canScore && tracking && sa === 0 && sb === 0 && serve!.num === 2 && (
            <p className="mb-1 text-[0.6875rem] leading-snug text-mute">Serving team wins the rally: tap <b>+</b>. Other team wins it: tap <ArrowLeftRight size={11} className="inline" aria-hidden /> to pass the serve.</p>
          )}
          <div className="flex items-center gap-2 pt-1">
            <p className={`flex-1 text-[0.8125rem] ${done ? 'font-semibold text-lime' : 'text-sub'}`}>
              {tracking && !done && <span className="tnum mr-1.5 rounded-[4px] bg-ink/6 px-1.5 py-0.5 font-bold text-ink" aria-label={`Score call ${scoreCall(serve!, sa, sb)}`}>{scoreCall(serve!, sa, sb)}</span>}
              {scoreStatus(sa, sb, match.target_points)}</p>
            {canScore && done && <Button size="sm" busy={busy === 'save' || saving} onClick={finish}><Check size={16} />Save result</Button>}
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
          {match && serve && <ServeChooser serve={serve} teams={teams} busy={saving || busy === 'serve'} onSet={async (args) => {
            setBusy('serve'); await run('setServe', { match_id: match.id, expected_version: match.version, ...args }, { success: args.action === 'off' ? 'Serve is not tracked in this game.' : 'Serve updated.' }); setBusy(null)
          }} />}
          {match && sa === 0 && sb === 0 && <Button variant="secondary" className="w-full" onClick={() => { setMenu(false); setSwap({}) }}><UserRoundCog size={17} />Change players</Button>}
          {match && <Button variant="danger" className="w-full" onClick={() => { setMenu(false); setCancel(true) }}><Ban size={17} />Cancel this match</Button>}
          {!match && (
            <Button variant="secondary" className="w-full" onClick={async () => { setMenu(false); await run('setCourtAvailable', { session_court_id: court.id, available: !court.available }, { success: court.available ? `${court.name} closed.` : `${court.name} open.` }) }}>
              <Power size={17} />{court.available ? 'Close this court' : 'Open this court'}
            </Button>
          )}
          {match && <p className="text-xs text-mute">Players go back to the queue in their old places. Cancelled games never count for ratings.</p>}
        </div>
      </Sheet>

      {match && swap && (
        <Sheet open onClose={() => setSwap(null)} title={swap.out ? `Who plays instead of ${swap.out.display_name}?` : 'Who comes off?'}>
          {!swap.out ? (
            <ul className="divide-y divide-line">
              {(['A', 'B'] as const).flatMap(t => teams[t].map(p => (
                <li key={p.id}><button type="button" onClick={() => setSwap({ out: p })} className="flex min-h-12 w-full items-center gap-3 py-1.5 text-left">
                  <Avatar name={p.display_name} photo={p.photo_key} team={t} size={30} zoom={false} /><span className="flex-1">{p.display_name}</span><span className="text-xs text-mute">Team {t}</span></button></li>
              )))}
            </ul>
          ) : waitingPlayers.length ? (
            <ul className="divide-y divide-line">
              {waitingPlayers.map(p => (
                <li key={p.id}><button type="button" disabled={busy === 'swap'} onClick={async () => {
                  setBusy('swap')
                  const ok = await run('swapPlayer', { match_id: match.id, out_id: swap.out!.id, in_id: p.id }, { success: `${p.display_name} is on ${court.name}. ${swap.out!.display_name} keeps their place in line.` })
                  setBusy(null); if (ok) setSwap(null)
                }} className="flex min-h-12 w-full items-center gap-3 py-1.5 text-left disabled:opacity-50">
                  <Avatar name={p.display_name} photo={p.photo_key} size={30} zoom={false} /><span className="flex-1">{p.display_name}</span><Repeat2 size={16} className="text-lime" /></button></li>
              ))}
            </ul>
          ) : <p className="text-sm text-sub">Nobody is waiting right now.</p>}
          <p className="mt-3 text-xs text-mute">You can change players until the first point.</p>
        </Sheet>
      )}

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

/** Pick who is serving, and turn serve tracking off for rally scoring. */
function ServeChooser({ serve, teams, busy, onSet }: { serve: Serve; teams: { A: PlayerRow[]; B: PlayerRow[] }; busy: boolean
  onSet: (a: { action: 'set'; team: 'A' | 'B'; player_id: string; num: 1 | 2 } | { action: 'off' | 'on' }) => void }) {
  const [num, setNum] = useState<'1' | '2'>(String(serve.num) as '1' | '2')
  if (serve.off) return <Button variant="secondary" className="w-full" disabled={busy} onClick={() => onSet({ action: 'on' })}><PickleBall size={16} />Track who serves</Button>
  return (
    <div className="card mb-2 p-3">
      <div className="mb-2 flex items-center justify-between gap-2"><span className="text-sm font-semibold">Who is serving?</span>
        <div className="w-40"><Segmented label="Server number" value={num} onChange={setNum} options={[{ value: '1', label: 'Server 1' }, { value: '2', label: 'Server 2' }]} /></div></div>
      <div className="grid grid-cols-2 gap-1.5">
        {(['A', 'B'] as const).flatMap(t => teams[t].map(p => {
          const on = serve.player === p.id && serve.num === Number(num)
          return (
            <button key={p.id} type="button" disabled={busy} aria-pressed={on} onClick={() => onSet({ action: 'set', team: t, player_id: p.id, num: Number(num) as 1 | 2 })}
              className={`flex min-h-11 items-center gap-2 rounded-[var(--radius-btn)] border px-2 text-left text-sm disabled:opacity-50 ${on ? 'border-lime bg-lime/10 font-semibold' : 'border-line'} ${t === 'A' ? 'bg-team-a/40' : 'bg-team-b/40'}`}>
              {serve.player === p.id ? <PickleBall size={14} /> : <span className="size-3.5" />}<span className="min-w-0 flex-1 truncate">{p.display_name}</span>
            </button>
          )
        }))}
      </div>
      <button type="button" disabled={busy} onClick={() => onSet({ action: 'off' })} className="mt-2 text-xs text-sub underline disabled:opacity-50">Don't track serve (rally scoring)</button>
    </div>
  )
}
