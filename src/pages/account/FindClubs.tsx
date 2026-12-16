import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Calendar, ChevronRight, MapPin, Search, Users } from 'lucide-react'
import { useMember } from '@/lib/member'
import { Empty, Input, Spinner } from '@/components/ui'
import { AccountShell, gameTime } from './Shell'

interface ClubHit { slug: string; name: string; area: string | null; about: string | null; join_policy: 'open' | 'request'; members: number; next_game: number | null; live: number }

export function FindClubs() {
  const { call } = useMember()
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(t) }, [text])
  const r = useQuery({ queryKey: ['clubs', q], queryFn: () => call<ClubHit[]>('GET', `/api/clubs?q=${encodeURIComponent(q)}`), staleTime: 30_000 })
  return (
    <AccountShell>
      <p className="eyebrow">Club search</p>
      <h1 className="display mt-1 text-[2.75rem]">Find a club</h1>
      <div className="relative mt-4">
        <Search size={18} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute" />
        <Input value={text} onChange={e => setText(e.target.value)} placeholder="Club name or area" aria-label="Search clubs by name or area" className="pl-10" autoFocus />
      </div>
      <div className="mt-4">
        {r.isLoading ? <Spinner /> : r.isError ? <p className="card p-4 text-sm text-err">{r.error instanceof Error ? r.error.message : 'Could not search right now.'}</p>
          : !r.data?.length ? <Empty title={q ? 'No clubs found' : 'No clubs listed yet'} body={q ? 'Try another name or area.' : 'Clubs appear here once an organizer turns on club search in Settings.'} />
          : (
            <ul className="space-y-2">
              {r.data.map((c, i) => (
                <li key={c.slug} className="rise-in" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                  <Link to={`/c/${c.slug}`} className="card flex items-center gap-3 p-3.5 transition hover:border-lime/50">
                    <span className="display flex size-12 shrink-0 items-center justify-center rounded-[var(--radius-card)] bg-[linear-gradient(135deg,#1d5a8f,#2a7a3f)] text-xl">{c.name.slice(0, 1).toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2"><span className="truncate font-semibold">{c.name}</span>
                        {!!c.live && <span className="flex items-center gap-1 rounded-[4px] bg-lime/10 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-lime"><span className="live-dot size-1.5 rounded-full bg-lime" />Live</span>}</span>
                      <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-mute">
                        {c.area && <span className="flex items-center gap-1"><MapPin size={12} aria-hidden />{c.area}</span>}
                        <span className="flex items-center gap-1"><Users size={12} aria-hidden />{c.members} {c.members === 1 ? 'member' : 'members'}</span>
                        {c.next_game && <span className="flex items-center gap-1"><Calendar size={12} aria-hidden />{gameTime(c.next_game)}</span>}
                      </span>
                      {c.about && <span className="mt-1 line-clamp-1 block text-xs text-sub">{c.about}</span>}
                    </span>
                    <ChevronRight size={18} aria-hidden className="text-mute" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </div>
    </AccountShell>
  )
}
