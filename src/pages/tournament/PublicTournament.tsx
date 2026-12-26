import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import type { TData } from '@/domain/tournament'
import { api, loadAuth } from '@/lib/api'
import { Empty, Logo, Spinner } from '@/components/ui'
import { TournamentView } from './TournamentView'

interface Pub { club: { name: string; slug: string }; id: string; name: string; data: TData; updated_at: number; seq: number }
/** How often a phone asks for new scores. An unchanged tournament costs one tiny read. */
const POLL_MS = 5_000

/** The live tournament for players and families: open the link, no sign-in, scores update by themselves. */
export function PublicTournament() {
  const { key = '' } = useParams()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['public-t', key],
    queryFn: async () => {
      const prev = qc.getQueryData<Pub>(['public-t', key])
      // on a device running the demo, demo tournaments live on the device itself
      const r = await api<Pub | { unchanged: true; seq: number }>(loadAuth()?.backend === 'demo' ? 'demo' : 'cloud', 'GET', `/api/t/${encodeURIComponent(key)}${prev ? `?since=${prev.seq}` : ''}`)
      return 'unchanged' in r ? prev! : r
    },
    refetchInterval: POLL_MS, refetchIntervalInBackground: false, refetchOnWindowFocus: true, retry: 1,
  })
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 15_000); return () => clearInterval(t) }, [])
  useEffect(() => { if (q.data) document.title = `${q.data.name} · ${q.data.club.name}` }, [q.data])
  if (q.isLoading) return <Spinner />
  if (!q.data) return <div className="mx-auto max-w-md p-6"><Empty title="Tournament not found" body={q.error instanceof Error ? q.error.message : 'This link does not work.'} /></div>
  const t = q.data
  const ago = Math.max(0, Math.round((Date.now() - t.updated_at) / 60_000))
  return (
    <div className="mx-auto max-w-[1320px] px-4 pb-12 pt-4 lg:px-8 lg:pt-7">
      <header className="flex items-center gap-3">
        <Logo size={34} />
        <div className="min-w-0 flex-1">
          <div className="eyebrow truncate">{t.club.name}</div>
          <h1 className="display text-[1.75rem] leading-tight lg:text-[2.5rem]">{t.name}</h1>
        </div>
      </header>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-mute">{q.isFetching ? <RefreshCw size={12} className="animate-spin" aria-hidden /> : <span className="live-dot size-1.5 rounded-full bg-lime" />}
        Scores update by themselves. Last change {ago < 1 ? 'just now' : ago < 60 ? `${ago} min ago` : new Date(t.updated_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.</p>
      <div className="mt-3"><TournamentView data={t.data} /></div>
      <p className="mt-10 text-center text-xs text-mute">Run with PickleHub</p>
    </div>
  )
}
