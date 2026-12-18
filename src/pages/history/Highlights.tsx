import { useMemo, useState } from 'react'
import { Crown, Flame, Hourglass, Sparkles, Swords, Target, Timer, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { highlights } from '@/domain/highlights'
import { dayKey, dayLabel, shortName } from '@/lib/format'
import type { MatchPlayerRow, MatchRow } from '@/lib/model'
import { Avatar, Select } from '@/components/ui'

/** Game summary for one day, or for the last 30 days: longest, shortest, closest, biggest win, most points and who won most. Tap a tile to open that game. */
export function Highlights({ matches, mps, name, photo, tz, onOpen }: {
  matches: MatchRow[]; mps: MatchPlayerRow[]; name: (id: string) => string; photo: (id: string) => string | null | undefined
  tz?: string; onOpen: (id: string) => void
}) {
  const done = useMemo(() => matches.filter(m => m.status === 'completed' && m.winning_team), [matches])
  const days = useMemo(() => [...new Set(done.map(m => dayKey(m.ended_at ?? m.assigned_at, tz)))], [done, tz])
  const [scope, setScope] = useState<string>('latest')
  const day = scope === 'latest' ? days[0] : scope
  const list = useMemo(() => scope === 'all' ? done : done.filter(m => dayKey(m.ended_at ?? m.assigned_at, tz) === day), [done, scope, day, tz])
  const h = useMemo(() => highlights(list, mps), [list, mps])
  if (!done.length) return null
  const byId = new Map(list.map(m => [m.id, m]))
  const teams = (id: string) => {
    const m = byId.get(id)!
    const side = (t: 'A' | 'B') => mps.filter(x => x.match_id === id && x.team === t).map(x => shortName(name(x.player_id))).join(' & ')
    const w = m.winning_team ?? 'A', l = w === 'A' ? 'B' : 'A'
    return { line: `${side(w)} beat ${side(l)}`, score: `${Math.max(m.score_a, m.score_b)}–${Math.min(m.score_a, m.score_b)}` }
  }
  const label = scope === 'all' ? 'Last 30 days' : day ? dayLabel(byId.size ? (list[0].ended_at ?? list[0].assigned_at) : Date.now(), tz) : ''

  return (
    <section className="hl-card card mt-3 overflow-hidden p-3" aria-label="Game summary">
      <div className="flex items-center gap-2">
        <Sparkles size={18} className="text-lime" aria-hidden />
        <h2 className="display flex-1 text-[1.125rem] leading-none">Game summary</h2>
        <Select aria-label="Which games" value={scope} onChange={e => setScope(e.target.value)} className="max-w-[11rem] !min-h-9 !py-1 text-sm">
          <option value="latest">Latest game day</option>
          {days.slice(1).map(d => <option key={d} value={d}>{dayLabel(done.find(m => dayKey(m.ended_at ?? m.assigned_at, tz) === d)!.ended_at ?? 0, tz)}</option>)}
          <option value="all">Last 30 days</option>
        </Select>
      </div>
      <p className="mt-1 text-xs text-sub">{label} · {h.games} {h.games === 1 ? 'game' : 'games'} · {h.points} points{h.avg_min != null ? ` · about ${h.avg_min} min a game` : ''}</p>

      {h.top.length > 0 && (
        <div className="hl-top mt-3 flex items-center gap-3 rounded-[var(--radius-btn)] p-2.5">
          <div className="flex -space-x-2">{h.top.slice(0, 3).map(t => <Avatar key={t.player_id} name={name(t.player_id)} photo={photo(t.player_id)} size={36} />)}</div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-[0.6875rem] font-bold uppercase tracking-wider text-lime"><Crown size={12} aria-hidden />{h.top.length > 1 ? 'Most wins, tied' : 'Most wins'}</div>
            <div className="truncate text-sm font-semibold">{h.top.map(t => shortName(name(t.player_id))).join(', ')}</div>
          </div>
          <div className="display tnum text-right text-[1.375rem] leading-none">{h.top[0].wins}<span className="text-sm text-sub">/{h.top[0].games}</span></div>
        </div>
      )}

      <div className="mt-2 grid grid-cols-2 gap-2">
        {h.longest && <Tile icon={<Hourglass size={15} />} label="Longest game" value={`${h.longest.min} min`} {...teams(h.longest.id)} onClick={() => onOpen(h.longest!.id)} i={0} />}
        {h.shortest && <Tile icon={<Timer size={15} />} label="Shortest game" value={`${h.shortest.min} min`} {...teams(h.shortest.id)} onClick={() => onOpen(h.shortest!.id)} i={1} />}
        {h.closest && <Tile icon={<Swords size={15} />} label="Closest game" value={`by ${h.closest.margin}`} {...teams(h.closest.id)} onClick={() => onOpen(h.closest!.id)} i={2} />}
        {h.biggest && <Tile icon={<Zap size={15} />} label="Biggest win" value={`by ${h.biggest.margin}`} {...teams(h.biggest.id)} onClick={() => onOpen(h.biggest!.id)} i={3} />}
        {h.most_points && <Tile icon={<Flame size={15} />} label="Most points" value={`${h.most_points.points} pts`} {...teams(h.most_points.id)} onClick={() => onOpen(h.most_points!.id)} i={4} />}
        {h.avg_min != null && <Tile icon={<Target size={15} />} label="Average game" value={`${h.avg_min} min`} line={`${h.games} ${h.games === 1 ? 'game' : 'games'}`} score="" i={5} />}
      </div>
    </section>
  )
}

function Tile({ icon, label, value, line, score, onClick, i }: { icon: ReactNode; label: string; value: string; line: string; score: string; onClick?: () => void; i: number }) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-sub"><span className="text-lime" aria-hidden>{icon}</span>{label}</span>
      <span className="display tnum mt-1 block text-[1.375rem] leading-none">{value}{score && <span className="ml-1.5 text-sm text-sub">{score}</span>}</span>
      <span className="mt-1 block truncate text-xs text-sub">{line}</span>
    </>
  )
  const cls = 'hl-tile block w-full rounded-[var(--radius-btn)] border border-line bg-elev/60 p-2.5 text-left'
  const style = { animationDelay: `${i * 60}ms` }
  return onClick
    ? <button type="button" onClick={onClick} className={`${cls} transition-colors hover:border-lime/50 active:bg-lime/10`} style={style}>{body}</button>
    : <div className={cls} style={style}>{body}</div>
}
