import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Calendar, ChevronRight, MapPin, MonitorPlay, Users } from 'lucide-react'
import { useMember } from '@/lib/member'
import { endTime } from './account/Shell'

interface LiveMatch { court: string; score_a: number; score_b: number; target_points: number; status: 'assigned' | 'in_progress' }
interface LiveGame { session_id: string; slug: string; club_name: string; area: string | null; title: string; starts_at: number; board: boolean; players: number; courts: number; matches: LiveMatch[] }
interface Upcoming { id: string; slug: string; club_name: string; area: string | null; title: string; scheduled_at: number; planned_end: number | null; location: string | null; capacity: number | null; going_count: number }
interface Games { live: LiveGame[]; upcoming: Upcoming[] }

const dayKey = (ms: number) => new Date(ms).toDateString()
const dayLabel = (ms: number) => {
  const today = new Date(), d = new Date(ms)
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === tomorrow.toDateString()) return 'Tomorrow'
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).format(d)
}

/** Live and upcoming games from clubs that turned on club search, for the main page. */
export function GamesBoard() {
  const { call } = useMember()
  const r = useQuery({ queryKey: ['games'], queryFn: () => call<Games>('GET', '/api/games'), refetchInterval: 30_000, staleTime: 15_000 })
  if (r.isLoading) return <div className="card h-24 animate-pulse" aria-label="Loading games" />
  if (r.isError || !r.data) return null
  const { live, upcoming } = r.data
  if (!live.length && !upcoming.length) return (
    <section className="card p-4 text-sm text-sub">
      <p className="font-semibold text-ink">No games posted yet</p>
      <p className="mt-1">Clubs that turn on club search show their live and scheduled games here.</p>
    </section>
  )

  const days: { key: string; label: string; games: Upcoming[] }[] = []
  for (const g of upcoming) {
    const k = dayKey(g.scheduled_at)
    const last = days[days.length - 1]
    if (last?.key === k) last.games.push(g); else days.push({ key: k, label: dayLabel(g.scheduled_at), games: [g] })
  }

  return (
    <div className="space-y-5">
      {live.length > 0 && (
        <section aria-labelledby="live-now">
          <h2 id="live-now" className="eyebrow flex items-center gap-2"><span className="live-dot size-1.5 rounded-full bg-lime" />Live now</h2>
          <ul className="mt-2 space-y-2">
            {live.map((g, i) => (
              <li key={g.session_id} className="rise-in" style={{ animationDelay: `${Math.min(i, 6) * 50}ms` }}>
                <Link to={g.board ? `/c/${g.slug}/board` : `/c/${g.slug}`} className="card block p-3.5 transition hover:border-lime/50">
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{g.club_name}</span>
                      <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-mute">
                        <span className="truncate">{g.title}</span>
                        {g.area && <span className="flex items-center gap-1"><MapPin size={12} aria-hidden />{g.area}</span>}
                        <span className="flex items-center gap-1"><Users size={12} aria-hidden />{g.players} at the courts</span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 rounded-[4px] bg-lime/10 px-2 py-1 text-xs font-semibold text-lime">
                      {g.board ? <><MonitorPlay size={14} aria-hidden />Watch</> : <>Club<ChevronRight size={14} aria-hidden /></>}
                    </span>
                  </span>
                  {g.matches.length > 0 && (
                    <span className="mt-2.5 flex flex-wrap gap-1.5">
                      {g.matches.slice(0, 4).map(m => (
                        <span key={m.court} className="tnum flex items-center gap-1.5 rounded-[4px] border border-line bg-bg px-2 py-1 text-xs">
                          <span className="text-mute">{m.court}</span>
                          {m.status === 'in_progress'
                            ? <span key={`${m.score_a}-${m.score_b}`} className="score-pop font-semibold">{m.score_a}–{m.score_b}</span>
                            : <span className="text-sub">starting</span>}
                        </span>
                      ))}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {days.length > 0 && (
        <section aria-labelledby="upcoming-games">
          <h2 id="upcoming-games" className="eyebrow flex items-center gap-2"><Calendar size={13} aria-hidden />Upcoming games</h2>
          <div className="mt-2 space-y-3">
            {days.map(d => (
              <div key={d.key}>
                <p className="mb-1.5 text-xs font-semibold text-sub">{d.label}</p>
                <ul className="space-y-2">
                  {d.games.map(g => (
                    <li key={g.id}>
                      <Link to={`/c/${g.slug}`} className="card flex items-center gap-3 p-3 transition hover:border-lime/50">
                        <span className="tnum w-16 shrink-0 text-center">
                          <span className="block text-sm font-semibold">{endTime(g.scheduled_at)}</span>
                          {g.planned_end && <span className="block text-[0.6875rem] text-mute">to {endTime(g.planned_end)}</span>}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{g.title}</span>
                          <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-mute">
                            <span className="truncate">{g.club_name}</span>
                            {(g.location || g.area) && <span className="flex items-center gap-1"><MapPin size={12} aria-hidden />{g.location || g.area}</span>}
                            <span className="flex items-center gap-1"><Users size={12} aria-hidden />{g.capacity ? `${g.going_count} of ${g.capacity} going` : `${g.going_count} going`}</span>
                          </span>
                        </span>
                        <ChevronRight size={18} aria-hidden className="text-mute" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
