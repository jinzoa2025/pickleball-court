import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { ChevronLeft, Calculator } from 'lucide-react'
import { can, useAuth, useClub } from '@/lib/session'
import type { ClubState } from '@/lib/model'
import { Segmented, Spinner } from '@/components/ui'
import { oneDp, plan, solve, wholeMin, type PlanInput, type SolveFor, type Target } from '@/domain/planner'

type Source = 'live' | 'next' | 'default'
interface Inputs { people: string; courts: string; minutes: string; hours: string }

const DEFAULTS: Inputs = { people: '32', courts: '3', minutes: '7', hours: '4' }

/** Starting numbers from the game on now, the next game on the calendar, or plain defaults. */
function startFrom(s: ClubState, src: Source): Inputs {
  if (src === 'live' && s.live) {
    const people = s.live.queue.filter(q => q.state !== 'left').length
    const courts = s.live.courts.filter(c => c.available).length
    return { ...DEFAULTS, people: String(people || DEFAULTS.people), courts: String(courts || DEFAULTS.courts) }
  }
  const g = src === 'next' ? s.schedule[0] : undefined
  if (g) {
    const guests = (g.signups ?? []).filter(x => x.status === 'confirmed').reduce((a, x) => a + (x.guests || 0), 0)
    const people = g.going_count + guests || g.capacity || Number(DEFAULTS.people)
    const courts = Number(g.config?.court_count) || Number(DEFAULTS.courts)
    const hrs = g.planned_end ? (g.planned_end - g.scheduled_at) / 3_600_000 : 0
    return { ...DEFAULTS, people: String(people), courts: String(courts), hours: hrs > 0 ? String(Math.round(hrs * 4) / 4) : DEFAULTS.hours }
  }
  return DEFAULTS
}

const list = (t: string, max: number) => [...new Set(t.split(/[\s,]+/).map(Number).filter(x => Number.isFinite(x) && x > 0 && x <= max))].sort((a, b) => a - b).slice(0, 8)

/** Admin calculator: games and waiting time before a session. Pure math in the browser, nothing saved. */
export function SessionPlannerPage() {
  const { auth } = useAuth()
  const club = useClub()
  if (club.isLoading) return <Spinner />
  const s = club.data
  if (!s || !auth) return null
  if (!can(auth.role, 'admin')) return <Navigate to="/settings" replace />
  return <Planner s={s} />
}

function Planner({ s }: { s: ClubState }) {
  const sources: { value: Source; label: string }[] = [
    ...(s.live ? [{ value: 'live' as const, label: 'Game on now' }] : []),
    ...(s.schedule.length ? [{ value: 'next' as const, label: 'Next game' }] : []),
    { value: 'default', label: 'Defaults' },
  ]
  const [src, setSrc] = useState<Source>(sources[0].value)
  const [v, setV] = useState<Inputs>(() => startFrom(s, sources[0].value))
  const [singles, setSingles] = useState(false)
  const [peopleList, setPeopleList] = useState('28, 32, 40, 50')
  const [minList, setMinList] = useState('5, 7, 10')
  const perGame = singles ? 2 : 4
  const courts = Number(v.courts), hours = Number(v.hours)

  const [by, setBy] = useState<SolveFor>('gameMinutes')
  // a target being typed (games, games per person or wait) stays as typed until the box loses focus
  const [draft, setDraft] = useState<{ t: Target; text: string } | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const pick = (x: Source) => { setSrc(x); setV(startFrom(s, x)); setNote(null) }
  const set = (k: keyof Inputs) => (e: React.ChangeEvent<HTMLInputElement>) => { setNote(null); setV(o => ({ ...o, [k]: e.target.value })) }
  const input: PlanInput = { people: Number(v.people), courts, gameMinutes: Number(v.minutes), hours, perGame }
  const p = plan(input)

  /** Typing a target works back to the input picked under "To hit a target, change". */
  const aim = (t: Target, text: string) => {
    setDraft({ t, text })
    if (text.trim() === '') return
    const r = solve(input, t, Number(text), by)
    setNote(r.problem)
    if (!r.problem) setV({ people: String(r.input.people), courts: String(r.input.courts), minutes: String(r.input.gameMinutes), hours: String(r.input.hours) })
  }
  const shown = (t: Target, computed: string) => (draft?.t === t ? draft.text : p.problem ? '' : computed)
  const solveOptions: { value: SolveFor; label: string }[] = [
    { value: 'gameMinutes', label: 'Minutes' }, { value: 'people', label: 'People' }, { value: 'hours', label: 'Hours' }, { value: 'courts', label: 'Courts' },
  ]

  // the headcount above always gets its own row, so it can be compared with the others
  const rows = list(`${peopleList},${v.people}`, 500), cols = list(minList, 120)
  const table = cols.map(m => ({ m, total: plan({ people: Math.max(perGame, ...rows), courts, gameMinutes: m, hours, perGame }) }))

  return (
    <div className="mx-auto max-w-xl">
      <Link to="/admin" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-sub hover:text-ink"><ChevronLeft size={16} aria-hidden />Club admin</Link>
      <h1 className="display flex items-center gap-2 text-[1.5rem] leading-tight"><Calculator size={20} aria-hidden />Session planner</h1>

      {sources.length > 1 && <div className="mt-2"><Segmented label="Start from" value={src} onChange={pick} options={sources} /></div>}

      <section className="card mt-2 p-3">
        <div className="grid grid-cols-4 gap-2">
          <Num label="People" value={v.people} onChange={set('people')} />
          <Num label="Courts" value={v.courts} onChange={set('courts')} />
          <Num label="Game min" value={v.minutes} onChange={set('minutes')} step="0.5" />
          <Num label="Hours" value={v.hours} onChange={set('hours')} step="0.25" />
        </div>
        <div className="mt-2"><Segmented label="Players per game" value={singles ? 's' : 'd'} onChange={x => setSingles(x === 's')} options={[{ value: 'd', label: 'Doubles · 4' }, { value: 's', label: 'Singles · 2' }]} /></div>
      </section>

      <section className="card mt-2 p-3">
        <div className="grid grid-cols-4 gap-2">
          <Aim label="Games" value={shown('games', String(p.totalGames))} onChange={t => aim('games', t)} onBlur={() => setDraft(null)} />
          <Aim label="Each" value={shown('perPerson', oneDp(p.gamesPerPerson))} onChange={t => aim('perPerson', t)} onBlur={() => setDraft(null)} accent />
          <Aim label="Wait min" value={shown('wait', String(wholeMin(p.waitMinutes)))} onChange={t => aim('wait', t)} onBlur={() => setDraft(null)} />
          <div className="min-w-0 text-center">
            <span className="block text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">Sit out</span>
            <div className="display tnum mt-0.5 flex min-h-10 items-center justify-center text-[1.25rem]">{p.problem ? '–' : p.sittingOut}</div>
          </div>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <span className="shrink-0 text-xs leading-tight text-sub">Type a target,<br />it changes</span>
          <div className="min-w-0 flex-1"><Segmented label="To hit a target, change" value={by} onChange={x => { setBy(x); setNote(null) }} options={solveOptions} /></div>
        </div>
        {(note || p.problem) && <p className="mt-1.5 text-xs text-err">{note || p.problem}</p>}
        {!note && !p.problem && p.courtsUsed < courts && <p className="mt-1.5 text-xs text-mute">Only {p.courtsUsed} of {courts} courts can be filled with {v.people} people.</p>}
      </section>

      <section className="card mt-3 overflow-hidden">
        <div className="flex items-baseline justify-between px-3 pt-2.5">
          <h2 className="text-sm font-bold">Compare</h2>
          <span className="text-xs text-mute">{courts} courts · {hours} h · {singles ? 'singles' : 'doubles'}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="mt-1.5 w-full text-sm tnum">
            <thead>
              <tr className="border-b border-line text-[0.6875rem] uppercase tracking-wider text-sub">
                <th scope="col" className="px-3 py-1.5 text-left font-semibold">People</th>
                {table.map(c => <th key={c.m} scope="col" className="px-2 py-1.5 text-right font-semibold">{c.m} min<span className="block normal-case tracking-normal text-mute">{c.total.problem ? '–' : `${c.total.totalGames} games`}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(n => (
                <tr key={n} className={`border-b border-line/60 last:border-0 ${n === Number(v.people) ? 'bg-lime/10' : ''}`}>
                  <th scope="row" className="px-3 py-1.5 text-left font-semibold">{n}</th>
                  {cols.map(m => {
                    const x = plan({ people: n, courts, gameMinutes: m, hours, perGame })
                    const here = n === Number(v.people) && m === Number(v.minutes)
                    return (
                      <td key={m} className={`px-2 py-1.5 text-right leading-tight ${here ? 'text-lime' : ''}`}>
                        {x.problem ? <span className="text-mute">–</span> : <><span className="font-semibold">{oneDp(x.gamesPerPerson)}</span><span className="text-xs text-sub"> · {wholeMin(x.waitMinutes)}m</span></>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-3 py-1.5 text-xs text-mute">Each cell: games per person · wait between turns.</p>
        <div className="grid grid-cols-2 gap-2 border-t border-line px-3 py-2">
          <ListInput label="People rows" value={peopleList} onChange={setPeopleList} />
          <ListInput label="Game minutes" value={minList} onChange={setMinList} />
        </div>
      </section>

      <details className="card mt-3 p-3 text-sm">
        <summary className="cursor-pointer font-semibold">How it's worked out</summary>
        <ul className="mt-2 space-y-1 text-sub">
          <li>Games per court = hours × 60 ÷ game minutes, whole games only{p.problem ? '' : ` (${p.rounds})`}.</li>
          <li>Total games = games per court × courts{p.problem ? '' : ` (${p.totalGames})`}.</li>
          <li>Games per person = total games × {perGame} ÷ people{p.problem ? '' : ` (${oneDp(p.gamesPerPerson)})`}.</li>
          <li>Wait = people sitting out ÷ people on court × game minutes{p.problem ? '' : ` (${p.sittingOut} ÷ ${p.onCourt} × ${v.minutes} = ${wholeMin(p.waitMinutes)} min)`}.</li>
          <li>Game minutes should include the time to change players. These are averages; the real draw can vary.</li>
        </ul>
      </details>
    </div>
  )
}

function Num({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block min-w-0">
      <span className="block text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">{label}</span>
      <input type="number" inputMode="decimal" min={0} {...p}
        className="tnum mt-0.5 w-full min-h-10 rounded-[var(--radius-btn)] border border-line bg-bg px-2 text-center text-[1.0625rem] font-semibold text-ink focus:border-lime/70 focus:outline-none" />
    </label>
  )
}

/** A result you can also type a target into. */
function Aim({ label, value, onChange, onBlur, accent }: { label: string; value: string; onChange: (t: string) => void; onBlur: () => void; accent?: boolean }) {
  return (
    <label className="block min-w-0">
      <span className="block text-center text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">{label}</span>
      <input type="number" inputMode="decimal" min={0} step="any" value={value} onChange={e => onChange(e.target.value)} onBlur={onBlur}
        className={`display tnum mt-0.5 w-full min-h-10 rounded-[var(--radius-btn)] border border-dashed border-line bg-elev/40 px-1 text-center text-[1.25rem] focus:border-lime/70 focus:outline-none ${accent ? 'text-lime' : 'text-ink'}`} />
    </label>
  )
}

function ListInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block min-w-0">
      <span className="block text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">{label}</span>
      <input value={value} onChange={e => onChange(e.target.value)} inputMode="numeric"
        className="tnum mt-0.5 w-full min-h-9 rounded-[var(--radius-btn)] border border-line bg-bg px-2 text-sm text-ink focus:border-lime/70 focus:outline-none" />
    </label>
  )
}
