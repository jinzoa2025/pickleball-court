import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Empty, Logo, Spinner } from '@/components/ui'

interface Board {
  club: { name: string; timezone: string }; session: { title: string; target: number } | null
  courts: { name: string; match: null | { score_a: number; score_b: number; status: string; team_a: string[]; team_b: string[] } }[]
  queue: string[]; leaders: { name: string; rating: number; games: number; wins: number }[]; at: number
}

/** Read-only board for a TV by the courts or for players' phones. No sign-in. */
export function PublicBoard() {
  const { slug = '' } = useParams()
  const q = useQuery({ queryKey: ['public', slug], queryFn: () => api<Board>('cloud', 'GET', `/api/public/${encodeURIComponent(slug)}`), refetchInterval: 8_000, retry: 1 })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <div className="mx-auto max-w-md p-6"><Empty title="Board not found" body={q.error instanceof Error ? q.error.message : 'This club has no public board.'} /></div>
  const b = q.data
  return (
    <div className="mx-auto max-w-[1400px] p-4 lg:p-8">
      <header className="flex items-center gap-3">
        <Logo size={36} />
        <div className="min-w-0 flex-1"><div className="eyebrow">{b.session ? 'Live now' : 'Club board'}</div><h1 className="display truncate text-[2.125rem] lg:text-[3rem]">{b.club.name}</h1></div>
        {b.session && <span className="flex items-center gap-2 rounded-[4px] bg-lime/10 px-3 py-1.5 text-sm font-bold uppercase text-lime"><span className="live-dot size-2 rounded-full bg-lime" />{b.session.title}</span>}
      </header>
      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_340px]">
        <section aria-label="Courts" className="grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {b.courts.length ? b.courts.map(c => (
            <article key={c.name} className={`card p-4 ${c.match ? 'shadow-[var(--shadow-glow)]' : ''}`}>
              <h2 className="display text-[1.375rem]">{c.name}</h2>
              {c.match ? (['A', 'B'] as const).map(t => (
                <div key={t} className={`mt-2 flex items-center gap-3 rounded-[var(--radius-btn)] px-3 py-2 ${t === 'A' ? 'bg-team-a/70' : 'bg-team-b/70'}`}>
                  <div className="min-w-0 flex-1 text-[0.9375rem] font-medium">{(t === 'A' ? c.match!.team_a : c.match!.team_b).map(n => <div key={n} className="truncate">{n}</div>)}</div>
                  <span className="display tnum text-[3.25rem] leading-none">{t === 'A' ? c.match!.score_a : c.match!.score_b}</span>
                </div>
              )) : <p className="mt-3 text-sub">Open</p>}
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
              <li key={l.name + i} className="flex items-center gap-3 text-[0.9375rem]"><span className={`display tnum w-6 ${i < 3 ? 'text-lime' : 'text-mute'}`}>{i + 1}</span><span className="flex-1 truncate">{l.name}</span><span className="tnum text-sub">{l.wins}–{l.games - l.wins}</span><span className="display tnum w-12 text-right text-[1.1875rem]">{l.rating}</span></li>
            ))}</ol> : <p className="mt-2 text-sm text-sub">Rankings appear after enough ranked games.</p>}
          </section>
        </aside>
      </div>
    </div>
  )
}
