import type { StarRank } from '@/domain/stars'
import { useEffect, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Trophy } from 'lucide-react'
import { api } from '@/lib/api'
import { isGameComplete } from '@/domain/scoring'
import { confetti } from '@/components/Confetti'
import { Empty, Logo, RankTag, Spinner } from '@/components/ui'

interface Board {
  club: { name: string; timezone: string }; session: { title: string; target: number } | null
  courts: { name: string; match: null | { score_a: number; score_b: number; status: string; target?: number; team_a: string[]; team_b: string[] } }[]
  queue: string[]; leaders: { name: string; rating: number; games: number; wins: number; star?: StarRank }[]; at: number; seq?: number
}
type Match = NonNullable<Board['courts'][number]['match']>

/** Who has won, or who is one point away. Win to the target, by 2. */
export function courtState(m: Match, fallback: number) {
  const target = m.target || fallback || 11, a = m.score_a, b = m.score_b
  if (isGameComplete(a, b, target)) return { winner: (a > b ? 'A' : 'B') as 'A' | 'B', point: null }
  if (Math.max(a, b) >= target - 1 && a !== b) return { winner: null, point: (a > b ? 'A' : 'B') as 'A' | 'B' }
  return { winner: null, point: null }
}

/** How often a TV asks for news. An unchanged board costs one tiny read. */
const POLL_MS = 1_200

/** Read-only board for a TV by the courts or for players' phones. No sign-in. */
export function PublicBoard() {
  const { slug = '' } = useParams()
  const qc = useQueryClient()
  const nav = useNavigate()
  // opened from inside the app: show a way back. A TV that opened the link straight shows none.
  const canBack = ((history.state as { idx?: number } | null)?.idx ?? 0) > 0
  const q = useQuery({
    queryKey: ['public', slug],
    queryFn: async () => {
      const prev = qc.getQueryData<Board>(['public', slug])
      const since = prev?.seq !== undefined ? `?since=${prev.seq}` : ''
      const r = await api<Board | { unchanged: true; seq: number }>('cloud', 'GET', `/api/public/${encodeURIComponent(slug)}${since}`)
      return 'unchanged' in r ? prev! : r
    },
    refetchInterval: POLL_MS, refetchIntervalInBackground: false, refetchOnWindowFocus: true, retry: 1,
  })
  // a small celebration once per won game
  const cheered = useRef(new Set<string>())
  useEffect(() => {
    q.data?.courts.forEach((c, i) => {
      if (!c.match) return
      const s = courtState(c.match, q.data!.session?.target ?? 11)
      const key = `${c.name}:${c.match.team_a.join()}:${c.match.score_a}-${c.match.score_b}`
      if (s.winner && !cheered.current.has(key)) {
        cheered.current.add(key)
        const el = document.querySelectorAll<HTMLElement>('[data-court]')[i]
        const r = el?.getBoundingClientRect()
        confetti(r ? { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 3) / innerHeight, count: 90 } : { count: 90 })
      }
    })
  }, [q.data])
  if (q.isLoading) return <Spinner />
  if (!q.data) return <div className="mx-auto max-w-md p-6"><Empty title="Board not found" body={q.error instanceof Error ? q.error.message : 'This club has no public board.'} /></div>
  const b = q.data
  return (
    <div className="mx-auto max-w-[1400px] p-4 lg:p-8">
      <header className="flex items-center gap-3">
        {canBack && <button type="button" onClick={() => nav(-1)} aria-label="Back" className="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-full text-sub hover:bg-ink/5 hover:text-ink"><ArrowLeft size={22} /></button>}
        <Logo size={36} />
        <div className="min-w-0 flex-1"><div className="eyebrow">{b.session ? 'Live now' : 'Club board'}</div><h1 className="display truncate text-[2.125rem] lg:text-[3rem]">{b.club.name}</h1></div>
        {b.session && <span className="flex items-center gap-2 rounded-[4px] bg-lime/10 px-3 py-1.5 text-sm font-bold uppercase text-lime"><span className="live-dot size-2 rounded-full bg-lime" />{b.session.title}</span>}
      </header>
      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_340px]">
        <section aria-label="Courts" className="grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {b.courts.length ? b.courts.map(c => (
            <article key={c.name} data-court className={`card p-4 ${c.match ? 'shadow-[var(--shadow-glow)]' : ''}`}>
              {(() => {
                const st = c.match ? courtState(c.match, b.session?.target ?? 11) : null
                return <>
                  <div className="flex items-center gap-2">
                    <h2 className="display flex-1 text-[1.375rem]">{c.name}</h2>
                    {st?.winner && <span className="win-badge flex items-center gap-1.5 rounded-full bg-gold px-3 py-1 text-sm font-bold uppercase text-bg"><Trophy size={15} aria-hidden />Winner</span>}
                    {st?.point && <span className="rounded-full border border-lime/60 px-3 py-1 text-sm font-bold uppercase text-lime">Game point</span>}
                  </div>
                  {c.match ? (['A', 'B'] as const).map(t => {
                    const won = st?.winner === t, lost = st?.winner && !won
                    return (
                      <div key={t} className={`mt-2 flex items-center gap-3 rounded-[var(--radius-btn)] px-3 py-2 transition-all duration-300 ${t === 'A' ? 'bg-team-a/70' : 'bg-team-b/70'} ${won ? 'win-row ring-2 ring-gold' : ''} ${lost ? 'opacity-45' : ''}`}>
                        <div className="min-w-0 flex-1 text-[0.9375rem] font-medium leading-tight">{(t === 'A' ? c.match!.team_a : c.match!.team_b).map(n => <div key={n} className="line-clamp-2 break-words">{n}</div>)}</div>
                        {won && <Trophy size={22} className="shrink-0 text-gold" aria-label="Winner" />}
                        <span key={t === 'A' ? c.match!.score_a : c.match!.score_b} className={`display tnum score-pop text-[3.25rem] leading-none ${won ? 'text-gold' : ''}`}>{t === 'A' ? c.match!.score_a : c.match!.score_b}</span>
                      </div>
                    )
                  }) : <p className="mt-3 text-sub">Open</p>}
                </>
              })()}
            </article>
          )) : <Empty title="No session running" body="Live courts show here during open play." />}
        </section>
        <aside className="space-y-5">
          {b.queue.length > 0 && (
            <section className="card p-4"><h2 className="display text-[1.375rem]">Up next</h2>
              <ol className="mt-2 space-y-1">{b.queue.slice(0, 12).map((n, i) => <li key={n + i} className="flex gap-3 text-[0.9375rem]"><span className={`display tnum w-6 ${i < 4 ? 'text-lime' : 'text-mute'}`}>{i + 1}</span>{n}</li>)}</ol>
            </section>
          )}
          <section className="card p-4"><h2 className="display text-[1.375rem]">Top 10</h2>
            {b.leaders.length ? <ol className="mt-2 space-y-1.5">{b.leaders.map((l, i) => (
              <li key={l.name + i} className="flex items-center gap-3 text-[0.9375rem]"><span className={`display tnum w-6 ${i < 3 ? 'text-lime' : 'text-mute'}`}>{i + 1}</span><span className="flex-1 truncate">{l.name}</span><span className="tnum text-sub">{l.wins}–{l.games - l.wins}</span><span className="w-[6.5rem] shrink-0 text-right"><RankTag rank={l.star} /></span></li>
            ))}</ol> : <p className="mt-2 text-sm text-sub">Rankings appear after enough ranked games.</p>}
          </section>
        </aside>
      </div>
    </div>
  )
}
