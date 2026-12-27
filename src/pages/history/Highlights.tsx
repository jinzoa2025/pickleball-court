import { useMemo, useState } from 'react'
import { ChevronRight, Crown, Flame, Hourglass, Sparkles, Swords, Timer, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { highlights } from '@/domain/highlights'
import { dayKey, dayLabel, shortName } from '@/lib/format'
import type { MatchPlayerRow, MatchRow } from '@/lib/model'
import { Avatar, Segmented, Select, Sheet } from '@/components/ui'

type Tab = 'overview' | 'standouts' | 'players'

/** Game summary: a small card on History that opens a sheet with three tabs (overview, standout games, players). Tap a standout to open that game. */
export function Highlights({ matches, mps, name, photo, tz, onOpen }: {
  matches: MatchRow[]; mps: MatchPlayerRow[]; name: (id: string) => string; photo: (id: string) => string | null | undefined
  tz?: string; onOpen: (id: string) => void
}) {
  const done = useMemo(() => matches.filter(m => m.status === 'completed' && m.winning_team), [matches])
  const days = useMemo(() => [...new Set(done.map(m => dayKey(m.ended_at ?? m.assigned_at, tz)))], [done, tz])
  const [scope, setScope] = useState<string>('latest')
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('overview')
  const day = scope === 'latest' ? days[0] : scope
  const list = useMemo(() => scope === 'all' ? done : done.filter(m => dayKey(m.ended_at ?? m.assigned_at, tz) === day), [done, scope, day, tz])
  const h = useMemo(() => highlights(list, mps), [list, mps])
  const table = useMemo(() => playerTable(list, mps), [list, mps])
  if (!done.length) return null
  const label = scope === 'all' ? 'Last 30 days' : list.length ? dayLabel(list[0].ended_at ?? list[0].assigned_at, tz) : ''
  const topNames = h.top.map(t => name(t.player_id))
  const dayName = (d: string) => dayLabel(done.find(m => dayKey(m.ended_at ?? m.assigned_at, tz) === d)!.ended_at ?? 0, tz)

  function go(id: string) { setOpen(false); onOpen(id) }
  function teamsOf(id: string) {
    const m = list.find(x => x.id === id)!
    const side = (t: 'A' | 'B') => mps.filter(x => x.match_id === id && x.team === t).map(x => shortName(name(x.player_id)))
    const w = m.winning_team ?? 'A', l = w === 'A' ? 'B' : 'A'
    return { winners: side(w), losers: side(l), score: `${Math.max(m.score_a, m.score_b)}–${Math.min(m.score_a, m.score_b)}` }
  }

  return (
    <>
      <button type="button" onClick={() => { setTab('overview'); setOpen(true) }} aria-label="Open the game summary"
        className="hl-card card group mt-3 flex w-full items-center gap-3 p-3 text-left transition-colors hover:border-lime/50">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-lime/12 text-lime"><Sparkles size={20} aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">Game summary · {label}</span>
          <span className="mt-0.5 block text-[0.9375rem] font-semibold leading-snug">
            {topNames.length ? <>{topNames.join(', ')} <span className="font-normal text-sub">{topNames.length > 1 ? 'tied for most wins' : 'won the most'}</span></> : `${h.games} games`}
          </span>
          <span className="tnum mt-0.5 block text-[0.75rem] text-sub">{h.games} {h.games === 1 ? 'game' : 'games'} · {h.points} points{h.avg_min != null ? ` · ${h.avg_min} min a game` : ''}</span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5 text-[0.8125rem] font-semibold text-lime">Open<ChevronRight size={16} className="transition-transform group-hover:translate-x-0.5" aria-hidden /></span>
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} title="Game summary" wide>
        <Select aria-label="Which games" value={scope} onChange={e => setScope(e.target.value)}>
          <option value="latest">Latest game day{days[0] ? `, ${dayName(days[0])}` : ''}</option>
          {days.slice(1).map(d => <option key={d} value={d}>{dayName(d)}</option>)}
          <option value="all">Last 30 days</option>
        </Select>
        <div className="sticky top-0 z-10 -mx-5 mt-3 bg-surf px-5 pb-2 pt-1">
          <Segmented label="Summary sections" value={tab} onChange={setTab}
            options={[{ value: 'overview', label: 'Overview' }, { value: 'standouts', label: 'Standouts' }, { value: 'players', label: 'Players' }]} />
        </div>

        {tab === 'overview' && (
          <div className="mt-1">
            <div className="grid grid-cols-3 gap-2">
              <Big n={h.games} label={h.games === 1 ? 'Game' : 'Games'} />
              <Big n={h.points} label="Points" />
              <Big n={h.avg_min ?? '—'} label="Min a game" />
            </div>
            {h.top.length > 0 && (
              <div className="hl-top mt-3 rounded-[var(--radius-card)] p-3">
                <div className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-lime"><Crown size={13} aria-hidden />{h.top.length > 1 ? 'Most wins, tied' : 'Most wins'}</div>
                <ul className="mt-2 space-y-2">
                  {h.top.slice(0, 3).map(t => (
                    <li key={t.player_id} className="flex items-center gap-3">
                      <Avatar name={name(t.player_id)} photo={photo(t.player_id)} size={40} />
                      <span className="min-w-0 flex-1 break-words font-semibold leading-tight">{name(t.player_id)}</span>
                      <span className="display tnum shrink-0 text-[1.5rem] leading-none">{t.wins}<span className="text-sm text-sub"> of {t.games}</span></span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-3 text-xs text-mute">{label}. Standout games and every player's record are in the other two tabs.</p>
          </div>
        )}

        {tab === 'standouts' && (
          <ul className="mt-1 space-y-2">
            {h.longest && <Standout icon={<Hourglass size={16} />} label="Longest game" value={`${h.longest.min} min`} {...teamsOf(h.longest.id)} onClick={() => go(h.longest!.id)} i={0} />}
            {h.shortest && <Standout icon={<Timer size={16} />} label="Shortest game" value={`${h.shortest.min} min`} {...teamsOf(h.shortest.id)} onClick={() => go(h.shortest!.id)} i={1} />}
            {h.closest && <Standout icon={<Swords size={16} />} label="Closest game" value={`won by ${h.closest.margin}`} {...teamsOf(h.closest.id)} onClick={() => go(h.closest!.id)} i={2} />}
            {h.biggest && <Standout icon={<Zap size={16} />} label="Biggest win" value={`won by ${h.biggest.margin}`} {...teamsOf(h.biggest.id)} onClick={() => go(h.biggest!.id)} i={3} />}
            {h.most_points && <Standout icon={<Flame size={16} />} label="Most points" value={`${h.most_points.points} points`} {...teamsOf(h.most_points.id)} onClick={() => go(h.most_points!.id)} i={4} />}
          </ul>
        )}

        {tab === 'players' && (
          <div className="mt-1">
            <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 px-3 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-mute"><span>Player</span><span className="w-11 text-right">W–L</span><span className="w-12 text-right">Points</span></div>
            <ul className="divide-y divide-line rounded-[var(--radius-card)] border border-line">
              {table.map((r, i) => (
                <li key={r.id} className="hl-tile grid grid-cols-[1fr_auto_auto] items-center gap-x-3 px-3 py-2" style={{ animationDelay: `${Math.min(i, 10) * 30}ms` }}>
                  <span className="flex min-w-0 items-center gap-2.5"><Avatar name={name(r.id)} photo={photo(r.id)} size={32} /><span className="min-w-0 break-words text-[0.875rem] font-medium leading-tight">{name(r.id)}</span></span>
                  <span className="tnum w-11 text-right text-[0.875rem] font-semibold">{r.wins}–{r.losses}</span>
                  <span className={`tnum w-12 text-right text-[0.875rem] ${r.diff > 0 ? 'text-lime' : r.diff < 0 ? 'text-err' : 'text-sub'}`}>{r.diff > 0 ? '+' : ''}{r.diff}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-mute">Points means points won minus points lost in these games.</p>
          </div>
        )}
      </Sheet>
    </>
  )
}

function Big({ n, label }: { n: number | string; label: string }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-elev/60 px-2 py-2.5 text-center">
      <div className="display tnum text-[1.75rem] leading-none">{n}</div>
      <div className="mt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">{label}</div>
    </div>
  )
}

function Standout({ icon, label, value, winners, losers, score, onClick, i }: { icon: ReactNode; label: string; value: string; winners: string[]; losers: string[]; score: string; onClick: () => void; i: number }) {
  return (
    <li className="hl-tile" style={{ animationDelay: `${i * 50}ms` }}>
      <button type="button" onClick={onClick} className="group flex w-full items-center gap-3 rounded-[var(--radius-card)] border border-line bg-elev/50 p-3 text-left transition-colors hover:border-lime/50 active:bg-lime/10">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-lime/12 text-lime" aria-hidden>{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-sub">{label}</span>
            <span className="display tnum text-[1.0625rem] leading-tight">{value}</span>
          </span>
          <span className="mt-1 block text-[0.875rem] leading-snug"><span className="font-semibold">{winners.join(' & ')}</span><span className="text-sub"> beat </span>{losers.join(' & ')}</span>
          <span className="tnum mt-0.5 block text-[0.75rem] text-sub">{score}</span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-mute transition-transform group-hover:translate-x-0.5" aria-hidden />
      </button>
    </li>
  )
}

/** Wins, losses and points won minus lost for every player in these games, most wins first. */
function playerTable(list: MatchRow[], mps: MatchPlayerRow[]) {
  const byId = new Map(list.map(m => [m.id, m]))
  const t = new Map<string, { id: string; wins: number; losses: number; diff: number }>()
  for (const p of mps) {
    const m = byId.get(p.match_id)
    if (!m || !m.winning_team) continue
    const r = t.get(p.player_id) ?? { id: p.player_id, wins: 0, losses: 0, diff: 0 }
    if (m.winning_team === p.team) r.wins++; else r.losses++
    r.diff += p.team === 'A' ? m.score_a - m.score_b : m.score_b - m.score_a
    t.set(p.player_id, r)
  }
  return [...t.values()].sort((a, b) => b.wins - a.wins || a.losses - b.losses || b.diff - a.diff)
}
