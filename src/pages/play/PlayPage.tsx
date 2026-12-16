import { useEffect, useMemo, useState } from 'react'
import { JoinRequestsNote } from '@/pages/players/JoinRequests'
import { Hourglass, LayoutGrid, Play as PlayIcon, QrCode, Square, Trophy, Users } from 'lucide-react'
import { FORMAT_LABEL, MODE_LABEL, type MatchFormat } from '@/domain/types'
import type { PlayerRow } from '@/lib/model'
import { can, useAuth, useClub, useOp } from '@/lib/session'
import { Button, Empty, IconButton, Sheet, Spinner, Stat } from '@/components/ui'
import { CourtCard } from './CourtCard'
import { NextUp } from './NextUp'
import { NewsBar, NewsButton } from './Announcements'
import { QueuePanel } from './QueuePanel'
import { ManualTeamsSheet, StartSessionSheet } from './Sheets'
import { asset } from '@/lib/format'
import { CourtScene } from '@/components/Court3DLazy'
import { CheckinQrSheet, MyQueueCard, QrButton, ScheduleSection } from './ScheduleAndCheckin'

function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

export function PlayPage() {
  const { auth } = useAuth()
  const club = useClub()
  const { run, pendingName } = useOp()
  const now = useNow()
  const [start, setStart] = useState(false)
  const [manual, setManual] = useState<null | { a: string[]; b: string[]; format?: MatchFormat }>(null)
  const [close, setClose] = useState(false)
  const [qr, setQr] = useState(false)
  const s = club.data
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
        <Empty title="Courts are quiet" body="When a session starts you’ll see live courts, the queue and fair teams here." image={asset('images/paddle.webp')}>
          {admin && <Button size="lg" onClick={() => setStart(true)}><PlayIcon size={18} />Start a session</Button>}
        </Empty>
        <ScheduleSection s={s} />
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

  return (
    <div>
      {admin && <JoinRequestsNote s={s} />}
      <div className="hidden sm:block">
        <Hero eyebrow={`${session.ranked_default ? 'Ranked arena' : 'Casual play'} · Live`} title={session.title}
          sub={`${MODE_LABEL[session.competition_mode]} · ${FORMAT_LABEL[session.default_format]} · To ${session.target_points}`}
          action={admin ? <Button variant="ghost" size="sm" onClick={() => setClose(true)}><Square size={14} />End session</Button> : undefined} />
        <div className="mt-3 flex justify-end gap-2"><NewsButton s={s} />{scorer && <QrButton onClick={() => setQr(true)} />}</div>
      </div>
      {/* phones: one slim line, so the courts show without scrolling */}
      <div className="flex items-center gap-2 sm:hidden">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5"><span className="live-dot size-1.5 shrink-0 rounded-full bg-lime" /><h1 className="truncate text-[1rem] font-semibold leading-tight">{session.title}</h1></div>
          <div className="tnum mt-0.5 flex items-center gap-3 whitespace-nowrap text-xs text-sub">
            <span className="flex items-center gap-1" title="Players here" aria-label={`${present} players here`}><Users size={13} />{present}</span>
            <span className="flex items-center gap-1 font-semibold text-lime" title="Waiting" aria-label={`${waiting} waiting`}><Hourglass size={13} />{waiting}</span>
            <span className="flex items-center gap-1" title="Courts in use" aria-label={`${liveMatches.length} of ${openCourts.length} courts in use`}><LayoutGrid size={13} />{liveMatches.length}/{openCourts.length}</span>
            <span className="flex items-center gap-1" title="Games played" aria-label={`${doneHere} games played`}><Trophy size={13} />{doneHere}</span>
          </div>
        </div>
        <NewsButton s={s} />
        {scorer && <IconButton label="Check-in QR" className="size-10 border border-line bg-surf" onClick={() => setQr(true)}><QrCode size={17} /></IconButton>}
        {admin && <IconButton label="End session" className="size-10 border border-line bg-surf" onClick={() => setClose(true)}><Square size={15} /></IconButton>}
      </div>
      <div className="mt-3 empty:hidden"><NewsBar s={s} /></div>
      {auth?.role === 'player' && <MyQueueCard s={s} byId={byId} />}

      <div className="mt-3 hidden grid-cols-4 gap-2 sm:grid">
        <Stat label="Present" value={present} />
        <Stat label="Courts" value={`${liveMatches.length}/${openCourts.length}`} />
        <Stat label="Waiting" value={waiting} accent />
        <Stat label="Games" value={doneHere} />
      </div>

      <div className="mt-3 sm:mt-5 lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-6">
        <div className="space-y-3 sm:space-y-5">
          <NextUp sessionId={session.id} proposal={live.proposal} byId={byId} freeCourts={freeCourts} waiting={waiting}
            waitingPlayers={waitingPlayers}
            defaultFormat={session.default_format} canScore={scorer} onManual={(a, b) => setManual({ a: a ?? [], b: b ?? [], format: a ? live.proposal?.format : undefined })} />
          <section aria-label="Courts">
            <h2 className="display mb-2 hidden text-[1.25rem] sm:block">Courts</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {live.courts.map(c => {
                const m = liveMatches.find(x => x.session_court_id === c.id) ?? null
                return <CourtCard key={c.id} court={c} match={m} teams={m ? teamsOf(m.id) : { A: [], B: [] }} canScore={scorer} now={now}
                  serveSaved={m ? session.config.serve?.[m.id] : undefined} waitingPlayers={waitingPlayers}
                  placing={pendingName === 'assignMatch'}
                  onPlaceHere={scorer && live.proposal ? () => run('assignMatch', { proposal_id: live.proposal!.id, session_court_id: c.id }, { success: 'Match is on court.' }) : undefined} />
              })}
            </div>
            {scorer && <Button variant="ghost" size="sm" className="mt-2" onClick={() => run('addCourt', { session_id: session.id }, { success: 'Court added.' })}>+ Add a court</Button>}
          </section>
        </div>
        <div className="mt-6 lg:mt-0">
          <QueuePanel sessionId={session.id} queue={live.queue} byId={byId} players={s.players} maxBypasses={Number(session.config.max_bypasses ?? s.settings.max_bypasses)} canScore={scorer} now={now} />
        </div>
      </div>

      <ScheduleSection s={s} />
      {qr && <CheckinQrSheet s={s} onClose={() => setQr(false)} />}
      {manual && <ManualTeamsSheet open onClose={() => setManual(null)} sessionId={session.id} queue={live.queue} byId={byId} format={manual.format ?? session.default_format} initialA={manual.a} initialB={manual.b} />}
      <Sheet open={close} onClose={() => setClose(false)} title="End session"
        footer={<><Button variant="ghost" className="flex-1" onClick={() => setClose(false)}>Keep going</Button>
          <Button variant="danger" className="flex-1" busy={pendingName === 'closeSession'} onClick={async () => { if (await run('closeSession', { session_id: session.id }, { success: 'Session ended. Results are saved.' })) setClose(false) }}>End session</Button></>}>
        <p className="text-sm text-sub">{liveMatches.length ? `${liveMatches.length} match${liveMatches.length > 1 ? 'es are' : ' is'} still on court. Unfinished matches are cancelled and never count. ` : ''}Finished games and ratings stay saved.</p>
      </Sheet>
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
