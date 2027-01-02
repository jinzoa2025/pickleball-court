import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, Ban, Check, Goal, Hourglass, Keyboard, Minus, MoreHorizontal, Plus, Power, Repeat2, Send, ShieldCheck, Shuffle, SlidersHorizontal, Undo2, UserRoundCog, X } from 'lucide-react'
import { applyPoint, finalScoreCheck, isGameComplete, scoreStatus } from '@/domain/scoring'
import { scoreCall, serveLost, serveOf, type Serve } from '@/domain/serve'
import { FORMAT_LABEL, type Settings } from '@/domain/types'
import { ruleLabel, type CourtRule } from '@/domain/courtRules'
import type { ClubState, MatchRow, PlayerRow, ScoreClaim, SessionCourtRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { minutes } from '@/lib/format'
import { Avatar, Button, Field, IconButton, Input, Segmented, Sheet } from '@/components/ui'
import { PickleBall } from '@/components/PickleBall'
import { confetti } from '@/components/Confetti'
import { TargetSheet } from './TargetSheet'
import { CourtRuleSheet } from './CourtRuleSheet'

interface Props {
  court: SessionCourtRow; match: MatchRow | null; teams: { A: PlayerRow[]; B: PlayerRow[] }
  canScore: boolean; now: number; onPlaceHere?: () => void; placing?: boolean
  /** saved serve for this game, from the session */
  serveSaved?: unknown
  /** players waiting in the queue, to swap onto this court before the first point */
  waitingPlayers?: PlayerRow[]
  /** the signed-in player's team in this game, when the club lets players keep score */
  myTeam?: 'A' | 'B' | null
  /** a score a player sent, waiting for the other team */
  claim?: ScoreClaim
  /** the session's "play to" for new games */
  sessionTarget?: number
  sessionId?: string
  /** this court's rule for the session, if it has one */
  rule?: CourtRule | null
  /** club settings, for the level band in the rule picker */
  settings?: Partial<Settings>
  /** draw the next four for this court, by its rule */
  onDrawHere?: () => void
  drawing?: boolean
  /** why the teams drawn now can't start here */
  placeBlock?: string | null
}

type Step = { k: 'pt'; team: 'A' | 'B'; delta: 1 | -1 } | { k: 'lost' }
type Reply = { score_a: number; score_b: number; version: number; status: MatchRow['status']; serve?: Serve }

export function CourtCard({ court, match, teams, canScore: staff, now, onPlaceHere, serveSaved, waitingPlayers = [], myTeam = null, claim, sessionTarget, sessionId, rule = null, settings = {}, onDrawHere, drawing, placeBlock }: Props) {
  // scorers keep score on every court; a player keeps score on their own game when the club allows it
  const canScore = staff || !!myTeam
  const { run } = useOp()
  const qc = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const ref = useRef<HTMLElement>(null)
  const [menu, setMenu] = useState(false)
  const [cancel, setCancel] = useState(false)
  const [reason, setReason] = useState('')
  const [swap, setSwap] = useState<{ out?: PlayerRow } | null>(null)
  const [targetOpen, setTargetOpen] = useState(false)
  const [ruleOpen, setRuleOpen] = useState(false)
  const [typing, setTyping] = useState(false)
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
  // a sent score counts only while the score on court still matches it
  const sent = match && claim && !view && claim.version === match.version && claim.score_a === sa && claim.score_b === sb ? claim : null
  const other = (t: 'A' | 'B') => (t === 'A' ? 'B' : 'A')
  const said = sent ? `${sent.team === 'A' ? sent.score_a : sent.score_b}–${sent.team === 'A' ? sent.score_b : sent.score_a}` : ''
  const claimOp = async (name: 'submitScore' | 'confirmScore' | 'rejectScore', success: string) => {
    if (!match) return
    setBusy(name)
    const box = ref.current?.getBoundingClientRect()
    const ok = await run(name, { match_id: match.id, expected_version: match.version }, { success })
    setBusy(null)
    if (ok && name === 'confirmScore' && box) confetti({ x: (box.left + box.width / 2) / innerWidth, y: (box.top + box.height / 3) / innerHeight, count: 90 })
  }

  return (
    <article ref={ref} key={arrive} className={`card relative overflow-hidden ${arrive ? 'court-arrive' : ''} ${match ? 'shadow-[var(--shadow-glow)]' : ''} ${off ? 'opacity-60' : ''}`} aria-label={court.name}>
      <header className="flex items-center gap-2 border-b border-line px-3 py-1.5 sm:px-3.5 sm:py-2">
        <h3 className="display max-w-[55%] shrink-0 truncate text-[1.1875rem]">{court.name}</h3>
        <span className="min-w-0 flex-1 overflow-hidden">{match && tracking && !done && (
          <span className="call-chip tnum inline-flex items-center whitespace-nowrap rounded-[6px] border border-lime/40 bg-lime/10 px-2 py-0.5 text-[0.9375rem] font-extrabold leading-none tracking-wide text-lime" title="Score call: server score, receiver score, serve number" aria-label={`Score call ${scoreCall(serve!, sa, sb)}`}><span key={scoreCall(serve!, sa, sb)} className="serve-fade"><span className="min-[400px]:hidden">{scoreCall(serve!, sa, sb)}</span><span className="max-[399px]:hidden">{scoreCall(serve!, sa, sb).split('-').join(' - ')}</span></span></span>
        )}</span>
        {match ? (
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[0.6875rem] font-bold uppercase tracking-wider text-lime">
            <span className="live-dot size-1.5 rounded-full bg-lime" />{match.status === 'assigned' ? 'Starting' : 'Live'} · {minutes(now - (match.started_at ?? match.assigned_at))}
          </span>
        ) : <span className="text-[0.6875rem] font-bold uppercase tracking-wider text-sub">{off ? 'Closed' : 'Open'}</span>}
        {(staff || (canScore && !!match)) && <IconButton label={`${court.name} options`} className="-mr-2 size-9" onClick={() => setMenu(true)}><MoreHorizontal size={18} /></IconButton>}
      </header>
      {rule && (
        <div className="flex items-center gap-1.5 border-b border-line bg-lime/5 px-3 py-1 text-[0.6875rem] font-bold uppercase tracking-wider text-lime sm:px-3.5">
          <SlidersHorizontal size={12} aria-hidden />
          {staff ? <button type="button" onClick={() => setRuleOpen(true)} className="-my-1 truncate py-1 underline decoration-dotted underline-offset-2" aria-label={`Court rule: ${ruleLabel(rule)}. Change`}>{ruleLabel(rule)}</button>
            : <span className="truncate">{ruleLabel(rule)}</span>}
        </div>
      )}

      {match ? (
        <div className="p-2.5 sm:p-3">
          <div className="mb-1.5 flex flex-wrap gap-x-2 text-[0.6875rem] uppercase tracking-wider text-mute">
            <span>{FORMAT_LABEL[match.format]}</span><span>·</span><span>{match.ranked ? 'Ranked' : 'Casual'}</span><span>·</span>
            {staff ? <button type="button" onClick={() => setTargetOpen(true)} aria-label={`Plays to ${match.target_points}. Change`} className="-my-1 rounded-[4px] px-1 py-1 uppercase text-lime underline decoration-dotted underline-offset-2">To {match.target_points}</button>
              : <span>To {match.target_points}</span>}
          </div>
          {(['A', 'B'] as const).map(t => {
            const score = t === 'A' ? sa : sb
            const serving = tracking && serve!.team === t
            const side = tracking && !serving
            return (
              <div key={t} className={`team-row relative mb-1.5 flex items-center gap-2 overflow-hidden rounded-[var(--radius-btn)] border px-2.5 py-1.5 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'} ${serving ? 'is-serving' : ''}`}>
                <span aria-hidden className="serve-bar" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`whitespace-nowrap text-[0.625rem] font-bold uppercase tracking-[.14em] ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</span>
                    {tracking && (
                      <span aria-hidden={!serving} className="serve-chip flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-lime/15 px-1.5 py-px text-[0.5625rem] font-bold uppercase tracking-wider text-lime">
                        <PickleBall size={10} /><span key={`${serve!.team}${serve!.num}`} className="serve-fade">{serving ? (serve!.num === 1 ? '1st' : '2nd') : '1st'} serve</span>
                      </span>
                    )}
                  </div>
                  {teams[t].map(p => (
                    <div key={p.id} className="flex items-center gap-2 py-0.5"><Avatar name={p.display_name} photo={p.photo_key} team={t} size={22} />
                      <span title={p.display_name} className="min-w-0 truncate text-[0.8125rem] font-medium leading-tight sm:text-[0.875rem]">{p.display_name}</span>
                    </div>
                  ))}
                </div>
                {canScore && (
                  <button aria-label={`Take a point from Team ${t}`} disabled={busy === 'save' || score === 0} onClick={() => point(t, -1)}
                    className="tap-press flex size-9 shrink-0 touch-manipulation items-center justify-center rounded-[var(--radius-btn)] bg-ink/8 text-sub disabled:opacity-30"><Minus size={16} /></button>
                )}
                <output aria-label={`Team ${t} score`} className="display tnum w-11 shrink-0 text-center text-[2.25rem] leading-none sm:w-[52px] sm:text-[2.5rem]"><span key={score} className={score ? 'score-pop' : ''}>{score}</span></output>
                {canScore && (
                  <button
                    aria-label={side ? `Team ${t} won the rally. ${serve!.num === 1 ? '2nd serve.' : 'Side out.'}` : `Point to Team ${t}`}
                    title={side ? (serve!.num === 1 ? 'Won the rally: 2nd serve' : 'Won the rally: side out') : undefined}
                    disabled={busy === 'save' || done} onClick={() => (side ? rally(t) : point(t, 1))}
                    className={`score-btn tap-press relative size-11 shrink-0 touch-manipulation overflow-hidden rounded-[var(--radius-btn)] border-2 disabled:opacity-30 sm:size-12 ${side ? 'is-side border-lime/45 bg-surf text-lime' : 'border-lime bg-lime text-on-lime'}`}>
                    {tap[t] > 0 && <span key={tap[t]} aria-hidden className="tap-ring absolute inset-0 rounded-[inherit]" />}
                    <span aria-hidden className={`btn-layer ${side ? '' : 'is-on'}`}><Plus size={22} strokeWidth={2.6} /></span>
                    <span aria-hidden className={`btn-layer gap-0.5 ${side ? 'is-on' : ''}`}>
                      <ArrowLeftRight size={16} strokeWidth={2.4} />
                      <span className="text-[0.5625rem] font-bold uppercase leading-none tracking-wide">{side && serve!.num === 1 ? '2nd' : 'Side'}</span>
                    </span>
                  </button>
                )}
              </div>
            )
          })}
          {canScore && tracking && sa === 0 && sb === 0 && serve!.num === 2 && (
            <p className="mb-1 text-[0.6875rem] leading-snug text-mute">Serving team wins the rally: tap <b>+</b>. Other team wins it: tap <ArrowLeftRight size={11} className="inline" aria-hidden /> to pass the serve.</p>
          )}
          <div className="flex items-center gap-2 pt-1">
            <p className={`flex-1 text-[0.8125rem] ${done ? 'font-semibold text-lime' : 'text-sub'}`}>
              {scoreStatus(sa, sb, match.target_points)}</p>
            {staff && done && <Button size="sm" busy={busy === 'save' || saving} onClick={finish}><Check size={16} />Save result</Button>}
            {staff && !done && !sent && <Button size="sm" variant="ghost" className="whitespace-nowrap" disabled={saving} onClick={() => setTyping(true)}><Keyboard size={15} />Type score</Button>}
            {!staff && myTeam && done && !sent && <Button size="sm" busy={busy === 'submitScore' || saving} onClick={() => claimOp('submitScore', `Score sent. Team ${other(myTeam)} confirms it.`)}><Send size={15} />Send score</Button>}
          </div>
          {sent && (!myTeam || staff ? (
            <p className="claim-in mt-1.5 flex items-center gap-1.5 text-[0.75rem] text-sub"><Hourglass size={13} className="text-lime" />{sent.name} sent this score. Waiting for Team {other(sent.team)} to confirm.</p>
          ) : myTeam === sent.team ? (
            <div className="claim-in mt-1.5 flex items-center gap-2 rounded-[var(--radius-btn)] border border-line bg-elev/60 px-2.5 py-2">
              <Hourglass size={16} className="shrink-0 text-lime" />
              <p className="flex-1 text-[0.8125rem] leading-snug">Sent. Waiting for Team {other(sent.team)} to confirm.</p>
              <Button size="sm" variant="ghost" busy={busy === 'rejectScore'} onClick={() => claimOp('rejectScore', 'Score taken back. Fix it and send again.')}><Undo2 size={15} />Take back</Button>
            </div>
          ) : (
            <div className="claim-in mt-1.5 rounded-[var(--radius-btn)] border border-lime/50 bg-lime/10 p-2.5">
              <p className="flex items-center gap-1.5 text-[0.875rem] font-semibold"><ShieldCheck size={17} className="text-lime" />{sent.name} says Team {sent.team} won {said}. Is that right?</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="secondary" className="flex-1" busy={busy === 'rejectScore'} onClick={() => claimOp('rejectScore', 'Score sent back. Fix it together and send again.')}><X size={15} />Not right</Button>
                <Button size="sm" className="flex-1" busy={busy === 'confirmScore'} onClick={() => claimOp('confirmScore', `${court.name} result saved.`)}><Check size={16} />Confirm</Button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex min-h-[148px] flex-col items-center justify-center gap-3 p-4 text-center">
          <div className="relative h-14 w-24 rounded-[3px] border-2 border-line">
            <div className="absolute inset-y-0 left-1/2 w-px bg-line" /><div className="absolute inset-x-0 top-1/2 h-px bg-line" />
          </div>
          <p className="text-sm text-sub">{off ? 'This court is closed for now.' : 'Waiting for the next match.'}</p>
          {/* one way to start the next game: the Start button on the Next up card. Here it only says so. */}
          {!off && onPlaceHere && !placeBlock && <p className="text-sm font-semibold text-lime">Next teams are ready. Tap Start on {court.name} at the top.</p>}
          {!off && onDrawHere && rule && (
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" variant={onPlaceHere && !placeBlock ? 'secondary' : 'primary'} busy={drawing} onClick={onDrawHere}><Shuffle size={15} />Draw for {court.name}</Button>
            </div>
          )}
          {!off && staff && !rule && !match && <button type="button" onClick={() => setRuleOpen(true)} className="text-xs text-sub underline decoration-dotted underline-offset-2">Set a rule for this court</button>}
        </div>
      )}

      <Sheet open={menu} onClose={() => setMenu(false)} title={court.name}>
        <div className="space-y-2">
          {match && serve && <ServeChooser serve={serve} teams={teams} busy={saving || busy === 'serve'} onSet={async (args) => {
            setBusy('serve'); await run('setServe', { match_id: match.id, expected_version: match.version, ...args }, { success: args.action === 'off' ? 'Serve is not tracked in this game.' : 'Serve updated.' }); setBusy(null)
          }} />}
          {staff && match && <Button variant="secondary" className="w-full" onClick={() => { setMenu(false); setTargetOpen(true) }}><Goal size={17} />Change play to ({match.target_points})</Button>}
          {staff && match && sa === 0 && sb === 0 && <Button variant="secondary" className="w-full" onClick={() => { setMenu(false); setSwap({}) }}><UserRoundCog size={17} />Change players</Button>}
          {staff && match && !done && <Button variant="secondary" className="w-full" onClick={() => { setMenu(false); setTyping(true) }}><Keyboard size={17} />Type the final score</Button>}
          {staff && <Button variant="secondary" className="w-full" onClick={() => { setMenu(false); setRuleOpen(true) }}><SlidersHorizontal size={17} />{rule ? `Court rule: ${ruleLabel(rule)}` : 'Set a court rule (beginners, women’s…)'}</Button>}
          {staff && match && <Button variant="danger" className="w-full" onClick={() => { setMenu(false); setCancel(true) }}><Ban size={17} />Cancel this match</Button>}
          {staff && !match && (
            <Button variant="secondary" className="w-full" onClick={async () => { setMenu(false); await run('setCourtAvailable', { session_court_id: court.id, available: !court.available }, { success: court.available ? `${court.name} closed.` : `${court.name} open.` }) }}>
              <Power size={17} />{court.available ? 'Close this court' : 'Open this court'}
            </Button>
          )}
          {staff && match && <p className="text-xs text-mute">Players go back to the queue in their old places. Cancelled games never count for ratings.</p>}
          {!staff && <p className="text-xs text-mute">You keep score for your own game. When it ends, tap Send score and a player on the other team confirms it.</p>}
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

      {staff && match && <TargetSheet open={targetOpen} onClose={() => setTargetOpen(false)} sessionId={sessionId ?? match.session_id} sessionTarget={sessionTarget ?? match.target_points}
        game={{ id: match.id, court: court.name, target: match.target_points, score_a: sa, score_b: sb }} />}

      {staff && <CourtRuleSheet open={ruleOpen} onClose={() => setRuleOpen(false)} courtId={court.id} courtName={court.name} current={rule} waitingPlayers={waitingPlayers} settings={settings} />}
      {staff && match && typing && <ScoreEntrySheet onClose={() => setTyping(false)} courtName={court.name} matchId={match.id} version={match.version} target={match.target_points} teams={teams} now={{ a: sa, b: sb }} />}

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
        <div className="w-40"><Segmented label="Serve number" value={num} onChange={setNum} options={[{ value: '1', label: '1st serve' }, { value: '2', label: '2nd serve' }]} /></div></div>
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

/** No scorer on the court: type the final score the players report, and save the result in one tap. */
function ScoreEntrySheet({ onClose, courtName, matchId, version, target, teams, now }: {
  onClose: () => void; courtName: string; matchId: string; version: number; target: number; teams: { A: PlayerRow[]; B: PlayerRow[] }; now: { a: number; b: number }
}) {
  const { run, pendingName } = useOp()
  const [a, setA] = useState(now.a || now.b ? String(now.a) : '')
  const [b, setB] = useState(now.a || now.b ? String(now.b) : '')
  const na = Number(a), nb = Number(b)
  const filled = a.trim() !== '' && b.trim() !== ''
  const check = filled ? finalScoreCheck(na, nb, target) : null
  const names = (t: 'A' | 'B') => teams[t].map(p => p.display_name.split(' ')[0]).join(' & ')
  const save = async () => {
    const ok = await run('enterScore', { match_id: matchId, expected_version: version, score_a: na, score_b: nb }, { success: `${courtName} result saved, ${Math.max(na, nb)}–${Math.min(na, nb)}.` })
    if (ok) onClose()
  }
  return (
    <Sheet open onClose={onClose} title={`${courtName} final score`}
      footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button className="flex-1" disabled={!check?.ok} busy={pendingName === 'enterScore'} onClick={save}><Check size={16} />Save result</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-sub">Type the score the players report. Game to {target}, win by 2.</p>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
          {(['A', 'B'] as const).map((t, i) => (
            <label key={t} className={`block rounded-[var(--radius-btn)] border p-2 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'}`} style={{ order: i * 2 }}>
              <span className={`block text-[0.625rem] font-bold uppercase tracking-[.14em] ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</span>
              <span className="block truncate text-xs text-sub">{names(t)}</span>
              <Input inputMode="numeric" pattern="[0-9]*" maxLength={2} aria-label={`Team ${t} score`} value={t === 'A' ? a : b} autoFocus={t === 'A'}
                onChange={e => (t === 'A' ? setA : setB)(e.target.value.replace(/[^0-9]/g, ''))} className="display tnum mt-1 h-14 text-center text-[2rem]" />
            </label>
          ))}
          <div className="display pb-4 text-mute" style={{ order: 1 }}>–</div>
        </div>
        {check && (check.ok
          ? <p className="font-semibold text-lime">Team {na > nb ? 'A' : 'B'} wins {Math.max(na, nb)}–{Math.min(na, nb)}.</p>
          : <p className="text-warn">{check.reason}</p>)}
      </div>
    </Sheet>
  )
}
