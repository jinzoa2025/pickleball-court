import { useEffect, useState } from 'react'
import { Clock, MoonStar, Pause, Play as PlayIcon } from 'lucide-react'
import type { PlayerRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Avatar, Button, Sheet } from '@/components/ui'
import { PickleBall } from '@/components/PickleBall'

export interface Standby { since: number; until: number | null }

/** The standby the server keeps in the session config, if play is on standby. */
export function standbyOf(config: Record<string, unknown>): Standby | null {
  const c = config.standby as { since?: unknown; until?: unknown } | undefined
  if (!c || typeof c.since !== 'number') return null
  return { since: c.since, until: typeof c.until === 'number' ? c.until : null }
}

function useTick(ms: number) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
function countdown(ms: number) {
  if (ms <= 0) return null
  const m = Math.ceil(ms / 60_000)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60), r = m % 60
  return r ? `${h} hr ${r} min` : `${h} hr`
}

/** Takes "18:30" and gives the next time the clock shows it, today or tomorrow. */
export function nextAt(hhmm: string, now = Date.now()) {
  const [h, m] = hhmm.split(':').map(Number)
  const d = new Date(now); d.setHours(h, m, 0, 0)
  if (d.getTime() < now - 60_000) d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** Shown in place of the draw while play is on standby. Players see when play starts and that their place is kept. */
export function StandbyCard({ sessionId, standby, canScore, here, onEdit }: { sessionId: string; standby: Standby; canScore: boolean; here: PlayerRow[]; onEdit: () => void }) {
  const { run, pendingName } = useOp()
  const now = useTick(15_000)
  const left = standby.until ? countdown(standby.until - now) : null
  return (
    <section className="standby-card card relative overflow-hidden p-4 sm:p-5" aria-label="Play is on standby">
      <svg className="standby-lines pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 400 160" preserveAspectRatio="none" aria-hidden>
        <rect x="14" y="14" width="372" height="132" rx="4" pathLength={1} />
        <line x1="200" y1="14" x2="200" y2="146" pathLength={1} />
        <line x1="140" y1="14" x2="140" y2="146" pathLength={1} /><line x1="260" y1="14" x2="260" y2="146" pathLength={1} />
        <line x1="14" y1="80" x2="140" y2="80" pathLength={1} /><line x1="260" y1="80" x2="386" y2="80" pathLength={1} />
      </svg>
      <span className="standby-ball pointer-events-none absolute left-0 top-0" aria-hidden><PickleBall size={18} /></span>
      <div className="relative">
        <div className="flex items-center gap-2">
          <span className="standby-moon flex size-8 items-center justify-center rounded-full bg-lime/12 text-lime"><MoonStar size={17} /></span>
          <span className="eyebrow">On standby</span>
        </div>
        <h2 className="display mt-2 text-[1.75rem] leading-none sm:text-[2.125rem]">
          {standby.until ? <>Play starts <span className="text-lime">{clock(standby.until)}</span></> : 'Play starts soon'}
        </h2>
        <p className="mt-1.5 text-sm text-sub">
          {left ? <><Clock size={13} className="mr-1 inline align-[-2px]" />In {left}. </> : standby.until ? 'Any minute now. ' : ''}
          Wait clocks are stopped. Check in now to keep your place in line.
        </p>
        {here.length > 0 && (
          <div className="mt-3 flex items-center gap-2.5">
            <div className="flex -space-x-2">
              {here.slice(0, 6).map((p, i) => <span key={p.id} className="pop-in rounded-full ring-2 ring-surf" style={{ animationDelay: `${i * 70}ms` }}><Avatar name={p.display_name} photo={p.photo_key} size={30} zoom={false} /></span>)}
            </div>
            <span className="text-sm text-sub"><b className="tnum text-ink">{here.length}</b> checked in</span>
          </div>
        )}
        {canScore && (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="lg" className="btn-shine flex-1 sm:flex-none" busy={pendingName === 'setStandby'}
              onClick={() => run('setStandby', { session_id: sessionId, on: false }, { success: 'Play started. Wait clocks are running.' })}>
              <PlayIcon size={18} />Start play
            </Button>
            <Button variant="secondary" size="lg" onClick={onEdit}><Clock size={17} />Change time</Button>
          </div>
        )}
      </div>
    </section>
  )
}

const QUICK = ['17:30', '18:00', '18:30', '19:00', '19:30']

/** Put play on standby, with the time it starts if known. */
export function StandbySheet({ open, onClose, sessionId, current }: { open: boolean; onClose: () => void; sessionId: string; current: Standby | null }) {
  const { run, pendingName } = useOp()
  const [time, setTime] = useState('')
  useEffect(() => {
    if (!open) return
    const d = current?.until ? new Date(current.until) : null
    setTime(d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '')
  }, [open, current?.until])
  const go = async () => {
    const until = time ? nextAt(time) : null
    const ok = await run('setStandby', { session_id: sessionId, on: true, until }, { success: current ? 'Start time saved.' : 'On standby. Wait clocks are stopped.' })
    if (ok) onClose()
  }
  const label = (t: string) => new Date(nextAt(t)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <Sheet open={open} onClose={onClose} title={current ? 'Change start time' : 'Standby until play starts'}
      footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button className="flex-1" busy={pendingName === 'setStandby'} onClick={go}><Pause size={16} />{current ? 'Save time' : 'Go on standby'}</Button></>}>
      <ul className="space-y-1.5 text-sm text-sub">
        <li>Wait clocks stop, so nobody gets extra time for arriving early.</li>
        <li>Players can still check in. They keep their place in line.</li>
        <li>No teams are drawn until you tap <b className="text-ink">Start play</b>.</li>
      </ul>
      <div className="mt-4 text-sm font-semibold">Play starts at</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {QUICK.map(t => (
          <button key={t} type="button" onClick={() => setTime(t)}
            className={`tnum rounded-full border px-3.5 py-2 text-sm font-medium transition ${time === t ? 'border-lime bg-lime text-on-lime' : 'border-line bg-surf hover:border-lime/50'}`}>{label(t)}</button>
        ))}
        <button type="button" onClick={() => setTime('')} className={`rounded-full border px-3.5 py-2 text-sm font-medium transition ${!time ? 'border-lime bg-lime text-on-lime' : 'border-line bg-surf hover:border-lime/50'}`}>Not sure</button>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-sub">Other time
        <input type="time" value={time} onChange={e => setTime(e.target.value)} className="rounded-[var(--radius-btn)] border border-line bg-surf px-2.5 py-1.5 text-ink" />
      </label>
    </Sheet>
  )
}
