import type { StarRank } from '@/domain/stars'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Monitor, Trophy } from 'lucide-react'
import { api, loadAuth } from '@/lib/api'
import { isGameComplete } from '@/domain/scoring'
import { confetti } from '@/components/Confetti'
import { Empty, Logo, RankTag, Spinner } from '@/components/ui'

interface Board {
  club: { name: string; timezone: string }; session: { title: string; target: number } | null
  courts: { name: string; match: null | { score_a: number; score_b: number; status: string; target?: number; team_a: string[]; team_b: string[] } }[]
  queue: string[]; next?: { court: string | null; team_a: string[]; team_b: string[] } | null; leaders: { name: string; games: number; wins: number; star?: StarRank }[]; at: number; seq?: number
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
const POLL_MS = 3_000
const TV_KEY = 'ph-tv-look'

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
      // the on-device demo club has its board on this device too
      const a = loadAuth()
      const backend = a?.backend === 'demo' && a.club.slug === slug.toLowerCase() ? 'demo' : 'cloud'
      const r = await api<Board | { unchanged: true; seq: number }>(backend, 'GET', `/api/public/${encodeURIComponent(slug)}${since}`)
      return 'unchanged' in r ? prev! : r
    },
    refetchInterval: POLL_MS, refetchIntervalInBackground: false, refetchOnWindowFocus: true, retry: 1,
  })
  // a dark, high-contrast look for a TV across the room, kept on this screen
  const [tv, setTv] = useState(() => { try { return localStorage.getItem(TV_KEY) === '1' } catch { return false } })
  const toggleTv = () => setTv(v => { try { localStorage.setItem(TV_KEY, v ? '0' : '1') } catch { /* private mode */ } return !v })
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
  const next = b.next ?? null
  const nextNames = new Set(next ? [...next.team_a, ...next.team_b] : [])
  const rest = b.queue.filter(n => !nextNames.has(n))
  return (
    <div className={`board-page ${tv ? 'tv-look' : ''} min-h-dvh`}>
    <div className="mx-auto max-w-[1600px] p-4 lg:p-8">
      <header className="flex items-center gap-3">
        {canBack && <button type="button" onClick={() => nav(-1)} aria-label="Back" className="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-full text-sub hover:bg-ink/5 hover:text-ink"><ArrowLeft size={22} /></button>}
        <Logo size={36} />
        <div className="min-w-0 flex-1"><div className="eyebrow">{b.session ? 'Live now' : 'Club board'}</div><h1 className="display truncate text-[2.125rem] lg:text-[3rem]">{b.club.name}</h1></div>
        {b.session && <span className="hidden items-center gap-2 rounded-[4px] bg-lime/10 px-3 py-1.5 text-sm font-bold uppercase text-lime sm:flex"><span className="live-dot size-2 rounded-full bg-lime" />{b.session.title}</span>}
        <button type="button" onClick={toggleTv} aria-pressed={tv} className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-[var(--radius-btn)] border border-line px-3 text-sm font-semibold text-sub hover:text-ink"><Monitor size={17} aria-hidden />{tv ? 'Normal look' : 'TV look'}</button>
      </header>

      {next && (
        <section className="board-next card mt-5 p-4 lg:p-6" aria-label="Next on court">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 className="display text-[1.5rem] text-lime lg:text-[2.5rem]">Next on court</h2>
            {next.court ? <span className="display text-[1.5rem] lg:text-[2.5rem]">{next.court}</span>
              : <span className="text-lg text-sub lg:text-2xl">on the first court that opens</span>}
          </div>
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 lg:gap-6">
            {(['A', 'B'] as const).map((t, i) => (
              <div key={t} className={`team-box team-${t.toLowerCase()} rounded-[var(--radius-btn)] border-2 px-3 py-2 lg:px-5 lg:py-4 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'}`} style={{ order: i * 2 }}>
                <div className={`text-sm font-bold uppercase tracking-[.1em] lg:text-lg ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</div>
                {(t === 'A' ? next.team_a : next.team_b).map(n => <div key={n} className="break-words text-[1.375rem] font-bold leading-tight lg:text-[2.75rem]">{n}</div>)}
              </div>
            ))}
            <div className="display text-[1.25rem] text-mute lg:text-[2.25rem]" style={{ order: 1 }}>VS</div>
          </div>
        </section>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_380px]">
        <section aria-label="Courts" className="grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-2">
          {b.courts.length ? b.courts.map(c => (
            <article key={c.name} data-court className={`card p-4 ${c.match ? 'shadow-[var(--shadow-glow)]' : ''}`}>
              {(() => {
                const st = c.match ? courtState(c.match, b.session?.target ?? 11) : null
                return <>
                  <div className="flex items-center gap-2">
                    <h2 className="display flex-1 text-[1.5rem] lg:text-[2.25rem]">{c.name}</h2>
                    {st?.winner && <span className="win-badge flex items-center gap-1.5 rounded-full bg-gold px-3 py-1 text-sm font-bold uppercase text-bg lg:text-base"><Trophy size={15} aria-hidden />Winner</span>}
                    {st?.point && <span className="rounded-full border border-lime/60 px-3 py-1 text-sm font-bold uppercase text-lime lg:text-base">Game point</span>}
                  </div>
                  {c.match ? (['A', 'B'] as const).map(t => {
                    const won = st?.winner === t, lost = st?.winner && !won
                    return (
                      <div key={t} className={`team-box team-${t.toLowerCase()} mt-2 flex items-center gap-3 rounded-[var(--radius-btn)] border-2 px-3 py-2 transition-all duration-300 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'} ${won ? 'win-row ring-2 ring-gold' : ''} ${lost ? 'opacity-45' : ''}`}>
                        <div className="min-w-0 flex-1 text-[1.0625rem] font-semibold leading-tight lg:text-[1.75rem]">{(t === 'A' ? c.match!.team_a : c.match!.team_b).map(n => <div key={n} className="line-clamp-2 break-words">{n}</div>)}</div>
                        {won && <Trophy size={26} className="shrink-0 text-gold" aria-label="Winner" />}
                        <span key={t === 'A' ? c.match!.score_a : c.match!.score_b} className={`display tnum score-pop text-[3.25rem] leading-none lg:text-[4.5rem] ${won ? 'text-gold' : ''}`}>{t === 'A' ? c.match!.score_a : c.match!.score_b}</span>
                      </div>
                    )
                  }) : <p className="mt-3 text-lg text-sub lg:text-2xl">Open</p>}
                </>
              })()}
            </article>
          )) : <Empty title="No session running" body="Live courts show here during open play." />}
        </section>
        <aside className="space-y-5">
          {rest.length > 0 && (
            <section className="card p-4"><h2 className="display text-[1.375rem] lg:text-[1.75rem]">{next ? 'After that' : 'Up next'}</h2>
              <ol className="mt-2 space-y-1.5">{rest.slice(0, 12).map((n, i) => <li key={n + i} className="flex gap-3 text-[1.0625rem] font-medium lg:text-[1.5rem]"><span className={`display tnum w-8 ${i < 4 ? 'text-lime' : 'text-mute'}`}>{i + 1}</span>{n}</li>)}</ol>
            </section>
          )}
          <section className="card p-4"><h2 className="display text-[1.375rem]">Top 10</h2>
            {b.leaders.length ? <ol className="mt-2 space-y-1.5">{b.leaders.map((l, i) => (
              <li key={l.name + i} className="flex items-center gap-3 text-[0.9375rem] lg:text-base"><span className={`display tnum w-6 ${i < 3 ? 'text-lime' : 'text-mute'}`}>{i + 1}</span><span className="flex-1 truncate">{l.name}</span><span className="tnum text-sub">{l.wins}–{l.games - l.wins}</span><span className="w-[6.5rem] shrink-0 text-right"><RankTag rank={l.star} /></span></li>
            ))}</ol> : <p className="mt-2 text-sm text-sub">Rankings appear after enough ranked games.</p>}
          </section>
        </aside>
      </div>
    </div>
    </div>
  )
}
