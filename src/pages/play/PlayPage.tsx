import { useEffect, useMemo, useState } from 'react'
import { JoinRequestsNote } from '@/pages/players/JoinRequests'
import { Hourglass, LayoutGrid, MoonStar, Play as PlayIcon, QrCode, Square, Trophy, Users, Zap } from 'lucide-react'
import { FORMAT_LABEL, MODE_LABEL, type MatchFormat } from '@/domain/types'
import { cannotStart, courtRules } from '@/domain/courtRules'
import type { PlayerRow } from '@/lib/model'
import { can, useAuth, useClub, useOp } from '@/lib/session'
import { Button, Empty, IconButton, Sheet, Spinner } from '@/components/ui'
import { CourtCard } from './CourtCard'
import { NextUp } from './NextUp'
import { NewsBar, NewsButton } from './Announcements'
import { QueuePanel } from './QueuePanel'
import { SignupCheckIn } from './EventAdmin'
import { ManualTeamsSheet, StartSessionSheet } from './Sheets'
import { asset } from '@/lib/format'
import { CourtScene } from '@/components/Court3DLazy'
import { CheckinQrSheet, MyQueueCard, ScheduleSection } from './ScheduleAndCheckin'
import { StandbyCard, StandbySheet, standbyOf } from './Standby'
import { YouAreUp, type MyCall } from './YouAreUp'
import { SimplePlayer } from './SimplePlayer'
import { FinishedGames } from './FinishedGames'
import { TargetSheet } from './TargetSheet'
import { TeamsSheet } from './TeamsSheet'
import { TournamentEntry } from '@/pages/tournament/TournamentEntry'

function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

export function PlayPage() {
  const { auth: realAuth } = useAuth()
  const club = useClub()
  // PREVIEW ONLY (never merge): on the demo, ?as=<first name> shows Play as that player sees it
  const asName = new URLSearchParams(location.search).get('as')
  const pv = realAuth?.backend === 'demo' && asName && club.data ? club.data.players.find(p => p.display_name.toLowerCase().startsWith(asName.toLowerCase())) ?? null : null
  const auth = pv && realAuth ? { ...realAuth, role: 'player' as const } : realAuth
  const { run, pendingName } = useOp()
  const now = useNow()
  const [start, setStart] = useState(false)
  const [manual, setManual] = useState<null | { a: string[]; b: string[]; format?: MatchFormat }>(null)
  const [close, setClose] = useState(false)
  const [qr, setQr] = useState(false)
  const [standbyEdit, setStandbyEdit] = useState(false)
  const [targetOpen, setTargetOpen] = useState(false)
  const [teamsOpen, setTeamsOpen] = useState(false)
  // players see Simple mode unless they asked for everything on this phone
  const SIMPLE_OFF = 'ph-simple-off'
  const [everything, setEverything] = useState(() => { try { return localStorage.getItem(SIMPLE_OFF) === '1' } catch { return false } })
  const showEverything = (on: boolean) => { setEverything(on); try { localStorage.setItem(SIMPLE_OFF, on ? '1' : '0') } catch { /* private mode */ } }
  const [keepScore, setKeepScore] = useState(false)
  const s = pv && club.data ? { ...club.data, me: { ...club.data.me, role: 'player' as const, player_id: pv.id } } : club.data
  const byId = useMemo(() => new Map<string, PlayerRow>((s?.players ?? []).map(p => [p.id, p])), [s?.players])
  if (club.isLoading) return <Spinner />
  if (!s) return <Empty title="Could not load the club" body={club.error instanceof Error ? club.error.message : undefined}><Button onClick={() => club.refetch()}>Try again</Button></Empty>

  const scorer = can(auth?.role, 'scorer'), admin = can(auth?.role, 'admin')
  const live = s.live

  if (!live) {
    return (
      <div className="space-y-5">
        {admin && <JoinRequestsNote s={s} />}
        <NewsBar s={s} showEmpty />
        <Hero scene eyebrow="No session running" title="Game on." sub={admin ? 'Start a session now, or put games on the calendar for players to join.' : s.schedule.length ? 'Here are the next games on the calendar.' : 'An organizer starts the session when play begins.'} />
        <TournamentEntry where="top" />
        <Empty title="Courts are quiet" body="When a session starts you’ll see live courts, the queue and fair teams here." image={asset('images/paddle.webp')}>
          {admin && <Button size="lg" onClick={() => setStart(true)}><PlayIcon size={18} />Start a session</Button>}
        </Empty>
        <ScheduleSection s={s} />
        <TournamentEntry where="bottom" />
        {admin && start && <StartSessionSheet open onClose={() => setStart(false)} state={s} />}
      </div>
    )
  }

  const session = live.session
  const liveMatches = live.matches.filter(m => m.status === 'assigned' || m.status === 'in_progress')
  const doneHere = live.matches.filter(m => m.status === 'completed').length
  const present = live.queue.filter(q => q.state !== 'left').length
  const waiting = live.queue.filter(q => q.state === 'waiting').length
  const openCourts = live.courts.filter(c => c.available)
  const freeCourts = openCourts.filter(c => !liveMatches.some(m => m.session_court_id === c.id))
  const waitingPlayers = live.queue.filter(q => q.state === 'waiting').sort((x, y) => x.eligible_since - y.eligible_since || x.queue_order - y.queue_order)
    .map(q => byId.get(q.player_id)).filter(Boolean) as PlayerRow[]
  const teamsOf = (mid: string) => {
    const mps = live.match_players.filter(x => x.match_id === mid)
    const pick = (t: 'A' | 'B') => mps.filter(x => x.team === t).map(x => byId.get(x.player_id)).filter(Boolean) as PlayerRow[]
    return { A: pick('A'), B: pick('B') }
  }
  const standby = standbyOf(session.config)
  const here = live.queue.filter(q => q.state !== 'left').sort((a, b) => a.queue_order - b.queue_order).map(q => byId.get(q.player_id)).filter(Boolean) as PlayerRow[]
  const myMp = s.me.player_id ? live.match_players.find(x => x.player_id === s.me.player_id && x.active && liveMatches.some(m => m.id === x.match_id)) : undefined
  const myMatch = myMp ? liveMatches.find(m => m.id === myMp.match_id) : undefined
  const myCall: MyCall | null = myMp && myMatch ? { matchId: myMatch.id, court: live.courts.find(c => c.id === myMatch.session_court_id)?.name ?? 'Court',
    myTeam: myMp.team, teams: teamsOf(myMatch.id), assignedAt: myMatch.assigned_at } : null
  const rules = courtRules(session.config)
  const placeBlock = (scId: string, name: string) => live.proposal
    ? cannotStart(rules.get(scId), name, live.proposal.format, [...live.proposal.team_a, ...live.proposal.team_b].map(id => byId.get(id)?.current_rating ?? 0), s.settings, live.proposal.explanation)
    : null
  const startable = freeCourts.filter(c => !placeBlock(c.id, c.name))
  const winnersOn = !!session.config.winners
  const autoOn = session.config.auto_draw === true
  const teamsLabel = winnersOn ? `${MODE_LABEL[session.competition_mode]}, winners vs winners` : MODE_LABEL[session.competition_mode]
  if (auth?.role === 'player' && !everything && s.me.player_id) {
    const m = myMatch ?? null
    const mine = myMp?.team ?? null
    const canKeep = !!m && s.settings.player_scoring !== 0
    return (
      <div>
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5"><span className={`size-2 shrink-0 rounded-full ${standby ? 'bg-warn' : 'live-dot bg-lime'}`} /><h1 className="line-clamp-2 min-w-0 text-lg font-semibold leading-tight">{session.title}</h1></div>
          <NewsButton s={s} />
        </div>
        <div className="mt-3 empty:hidden"><NewsBar s={s} /></div>
        <SimplePlayer s={s} byId={byId} call={myCall} standbyUntil={standby ? standby.until ?? 0 : null} onShowAll={() => showEverything(true)} />
        {m && (
          <div className="mt-3 space-y-2">
            <CourtCard court={live.courts.find(c => c.id === m.session_court_id)!} match={m} teams={teamsOf(m.id)} canScore={false} now={now}
              myTeam={canKeep && keepScore ? mine : null} claim={session.config.claims?.[m.id]} serveSaved={session.config.serve?.[m.id]}
              sessionId={session.id} sessionTarget={session.target_points} rule={rules.get(m.session_court_id) ?? null} settings={s.settings} />
            {canKeep && <Button size="lg" variant="secondary" className="w-full" onClick={() => setKeepScore(v => !v)}>{keepScore ? 'Done keeping score' : 'Keep score for this game'}</Button>}
          </div>
        )}
        <YouAreUp call={myCall} />
      </div>
    )
  }

  const standbyBtn = scorer && !standby && <IconButton label="Standby until play starts" className="size-10 border border-line bg-surf max-[390px]:size-9" onClick={() => setStandbyEdit(true)}><MoonStar size={16} /></IconButton>

  return (
    <div>
      {admin && <JoinRequestsNote s={s} />}
      {/* tablets and desktop: one compact bar, so the courts sit near the top */}
      <section className="live-bar card relative hidden items-center gap-4 overflow-hidden px-4 py-3 sm:flex" aria-label="Session">
        <img src={asset('images/court-hero.webp')} alt="" className="size-12 shrink-0 rounded-[10px] object-cover object-right ring-1 ring-line" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[0.6875rem] font-bold uppercase tracking-[.12em] text-lime"><span className={`size-1.5 rounded-full ${standby ? 'bg-warn' : 'live-dot bg-lime'}`} />{session.ranked_default ? 'Ranked' : 'Casual'} · {standby ? 'Standby' : 'Live'}</div>
          <h1 className="display truncate text-[1.375rem] leading-tight">{session.title}</h1>
          <p className="truncate text-xs text-sub">{scorer
            ? <button type="button" onClick={() => setTeamsOpen(true)} className="text-lime underline decoration-dotted underline-offset-2">{teamsLabel}</button>
            : teamsLabel} · {FORMAT_LABEL[session.default_format]} · {scorer
            ? <button type="button" onClick={() => setTargetOpen(true)} className="text-lime underline decoration-dotted underline-offset-2">To {session.target_points}</button>
            : <>To {session.target_points}</>}</p>
        </div>
        <dl className="tnum hidden shrink-0 items-stretch divide-x divide-line rounded-[10px] border border-line bg-bg/60 md:flex">
          <LiveStat icon={<Users size={14} />} label="Here" value={present} />
          <LiveStat icon={<Hourglass size={14} />} label="Waiting" value={waiting} accent />
          <LiveStat icon={<LayoutGrid size={14} />} label="Courts" value={`${liveMatches.length}/${openCourts.length}`} />
          <LiveStat icon={<Trophy size={14} />} label="Games" value={doneHere} />
        </dl>
        <div className="flex shrink-0 items-center gap-2">
          <NewsButton s={s} />
          {standbyBtn}
          {scorer && <IconButton label="Check-in QR" className="size-10 border border-line bg-surf" onClick={() => setQr(true)}><QrCode size={17} /></IconButton>}
          {admin && <IconButton label="End session" className="size-10 border border-line bg-surf" onClick={() => setClose(true)}><Square size={15} /></IconButton>}
        </div>
      </section>
      {/* phones: the title and buttons on one line, the counts on their own line under it, so nothing runs into anything */}
      <div className="sm:hidden">
        <div className="flex items-center gap-2 max-[390px]:gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5"><span className={`size-1.5 shrink-0 rounded-full ${standby ? 'bg-warn' : 'live-dot bg-lime'}`} /><h1 className="line-clamp-2 min-w-0 text-[1rem] font-semibold leading-tight">{session.title}</h1></div>
          <NewsButton s={s} />
          {standbyBtn}
          {scorer && <IconButton label="Check-in QR" className="size-10 border border-line bg-surf max-[390px]:size-9" onClick={() => setQr(true)}><QrCode size={17} /></IconButton>}
          {admin && <IconButton label="End session" className="size-10 border border-line bg-surf max-[390px]:size-9" onClick={() => setClose(true)}><Square size={15} /></IconButton>}
        </div>
        <div className="tnum mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[0.8125rem] text-sub">
          <span className="flex items-center gap-1 whitespace-nowrap" title="Players here" aria-label={`${present} players here`}><Users size={14} />{present}</span>
          <span className="flex items-center gap-1 whitespace-nowrap font-semibold text-lime" title="Waiting" aria-label={`${waiting} waiting`}><Hourglass size={14} />{waiting}</span>
          <span className="flex items-center gap-1 whitespace-nowrap" title="Courts in use" aria-label={`${liveMatches.length} of ${openCourts.length} courts in use`}><LayoutGrid size={14} />{liveMatches.length}/{openCourts.length}</span>
          <span className="flex items-center gap-1 whitespace-nowrap" title="Games played" aria-label={`${doneHere} ${doneHere === 1 ? "game" : "games"} played`}><Trophy size={14} />{doneHere}</span>
          {scorer ? <button type="button" onClick={() => setTargetOpen(true)} className="-my-1 whitespace-nowrap py-1 font-semibold text-lime underline decoration-dotted underline-offset-2" aria-label={`New games play to ${session.target_points}. Change`}>To {session.target_points}</button>
            : <span className="whitespace-nowrap">To {session.target_points}</span>}
          {scorer ? <button type="button" onClick={() => setTeamsOpen(true)} className="-my-1 flex items-center gap-1 whitespace-nowrap py-1 font-semibold text-lime underline decoration-dotted underline-offset-2" aria-label={`Teams: ${teamsLabel}. Change`}>{winnersOn && <Trophy size={13} aria-hidden />}{teamsLabel}</button>
            : <span className="flex items-center gap-1 whitespace-nowrap">{winnersOn && <Trophy size={13} aria-hidden />}{teamsLabel}</span>}
          {autoOn && <span className="flex items-center gap-1 whitespace-nowrap rounded-full bg-lime/10 px-2 py-0.5 text-[0.75rem] font-semibold text-lime" title="Open courts get their next game by themselves"><Zap size={12} aria-hidden />Auto draw</span>}
        </div>
      </div>
      <div className="mt-3 empty:hidden"><NewsBar s={s} /></div>
      <div className="mt-3 empty:hidden"><TournamentEntry where="top" /></div>
      {auth?.role === 'player' && <Button variant="secondary" className="mt-3 w-full" onClick={() => showEverything(false)}>Back to the simple view</Button>}
      {auth?.role === 'player' && <MyQueueCard s={s} byId={byId} standbyUntil={standby ? standby.until ?? 0 : null} />}

      <div className="mt-3 sm:mt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3 sm:space-y-4">
          {standby ? <StandbyCard sessionId={session.id} standby={standby} canScore={scorer} here={here} onEdit={() => setStandbyEdit(true)} /> : <NextUp sessionId={session.id} proposal={live.proposal} byId={byId} freeCourts={startable} anyFree={freeCourts.length > 0} hasRules={rules.size > 0} waiting={waiting}
            waitingPlayers={waitingPlayers}
            defaultFormat={session.default_format} canScore={scorer} onManual={(a, b) => setManual({ a: a ?? [], b: b ?? [], format: a ? live.proposal?.format : undefined })} />}
          <section aria-label="Courts">
            <h2 className="display mb-2 hidden text-[1.125rem] sm:block">Courts</h2>
            <div className="court-grid grid gap-3">
              {live.courts.map(c => {
                const m = liveMatches.find(x => x.session_court_id === c.id) ?? null
                const mine = m && s.me.player_id ? live.match_players.find(x => x.match_id === m.id && x.player_id === s.me.player_id && x.active)?.team ?? null : null
                return <CourtCard key={c.id} court={c} match={m} teams={m ? teamsOf(m.id) : { A: [], B: [] }} canScore={scorer} now={now}
                  myTeam={s.settings.player_scoring === 0 ? null : mine} claim={m ? session.config.claims?.[m.id] : undefined}
                  serveSaved={m ? session.config.serve?.[m.id] : undefined} waitingPlayers={waitingPlayers} sessionId={session.id} sessionTarget={session.target_points}
                  placing={pendingName === 'assignMatch'} rule={rules.get(c.id) ?? null} settings={s.settings}
                  placeBlock={placeBlock(c.id, c.name)} drawing={pendingName === 'generateProposal'}
                  onDrawHere={scorer && !standby && c.available && !m ? () => run('generateProposal', { session_id: session.id, session_court_id: c.id }, { success: `Teams drawn for ${c.name}.` }) : undefined}
                  onPlaceHere={scorer && live.proposal ? () => run('assignMatch', { proposal_id: live.proposal!.id, session_court_id: c.id }, { success: 'Match is on court.' }) : undefined} />
              })}
            </div>
            {scorer && <Button variant="ghost" size="sm" className="mt-2" onClick={() => run('addCourt', { session_id: session.id }, { success: 'Court added.' })}>+ Add a court</Button>}
          </section>
        </div>
        <div className="mt-6 lg:sticky lg:top-5 lg:mt-0">
          {scorer && <SignupCheckIn s={s} />}
          <QueuePanel sessionId={session.id} pairs={session.config.pairs} queue={live.queue} byId={byId} players={s.players} maxBypasses={Number(session.config.max_bypasses ?? s.settings.max_bypasses)} canScore={scorer} now={standby ? standby.since : now} frozen={!!standby} myId={s.me.player_id} />
          <div className="mt-3 empty:hidden"><FinishedGames matches={live.matches} mps={live.match_players} courts={live.courts} byId={byId} myId={s.me.player_id} now={now} tz={s.club.timezone} sessionTitle={session.title} /></div>
        </div>
      </div>

      <ScheduleSection s={s} />
      <div className="mt-6 empty:hidden"><TournamentEntry where="bottom" /></div>
      {qr && <CheckinQrSheet s={s} onClose={() => setQr(false)} />}
      {scorer && <TeamsSheet open={teamsOpen} onClose={() => setTeamsOpen(false)} sessionId={session.id} mode={session.competition_mode} winners={winnersOn} keepTeams={session.config.winners_keep_teams !== false} autoDraw={autoOn} />}
      {scorer && <TargetSheet open={targetOpen} onClose={() => setTargetOpen(false)} sessionId={session.id} sessionTarget={session.target_points} />}
      {scorer && <StandbySheet open={standbyEdit} onClose={() => setStandbyEdit(false)} sessionId={session.id} current={standby} />}
      <YouAreUp call={myCall} />
      {manual && <ManualTeamsSheet open onClose={() => setManual(null)} sessionId={session.id} queue={live.queue} byId={byId} format={manual.format ?? session.default_format} initialA={manual.a} initialB={manual.b} />}
      <Sheet open={close} onClose={() => setClose(false)} title="End session"
        footer={<><Button variant="ghost" className="flex-1" onClick={() => setClose(false)}>Keep going</Button>
          <Button variant="danger" className="flex-1" busy={pendingName === 'closeSession'} onClick={async () => { if (await run('closeSession', { session_id: session.id }, { success: 'Session ended. Results are saved.' })) setClose(false) }}>End session</Button></>}>
        <p className="text-sm text-sub">{liveMatches.length ? `${liveMatches.length} match${liveMatches.length > 1 ? 'es are' : ' is'} still on court. Unfinished matches are cancelled and never count. ` : ''}Finished games and ratings stay saved.</p>
      </Sheet>
    </div>
  )
}

function LiveStat({ icon, label, value, accent }: { icon: React.ReactNode; label: string; value: React.ReactNode; accent?: boolean }) {
  return (
    <div className="flex min-w-[64px] flex-col items-center justify-center px-3 py-1.5">
      <dd key={String(value)} className={`num-pop display text-[1.25rem] leading-none ${accent ? 'text-lime' : ''}`}>{value}</dd>
      <dt className="mt-1 flex items-center gap-1 text-[0.625rem] font-semibold uppercase tracking-[.1em] text-sub">{icon}{label}</dt>
    </div>
  )
}

export function Hero({ eyebrow, title, sub, action, scene }: { eyebrow: string; title: string; sub?: string; action?: React.ReactNode; scene?: boolean }) {
  return (
    <section className={`play-hero relative overflow-hidden rounded-[var(--radius-card)] border border-line ${scene ? 'h-[200px] lg:h-[260px]' : 'h-[132px] lg:h-[168px]'}`}>
      {scene ? <CourtScene className="absolute inset-0" imgClass="object-right" /> : <img src={asset('images/court-hero.webp')} alt="" className="absolute inset-0 h-full w-full object-cover object-right" />}
      <div className="hero-shade absolute inset-0" />
      <div className="relative flex h-full flex-col justify-end p-4 lg:p-6">
        <div className="flex items-center gap-2"><span className="live-dot size-1.5 rounded-full bg-lime" /><span className="eyebrow">{eyebrow}</span></div>
        <h1 className="display mt-1 line-clamp-2 text-[2.125rem] lg:text-[2.875rem]">{title}</h1>
        {sub && <p className="mt-1 text-[0.8125rem] text-sub">{sub}</p>}
      </div>
      {action && <div className="absolute right-2 top-2 rounded-[var(--radius-card)] bg-surf/90 shadow-sm">{action}</div>}
    </section>
  )
}
