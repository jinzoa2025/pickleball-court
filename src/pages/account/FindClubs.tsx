import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Calendar, ChevronRight, DoorOpen, MapPin, Search, ShieldCheck, Users, X } from 'lucide-react'
import { useMember } from '@/lib/member'
import { Empty, Spinner } from '@/components/ui'
import { AccountShell, gameTime } from './Shell'

interface ClubHit { slug: string; name: string; area: string | null; about: string | null; join_policy: 'open' | 'request'; members: number; next_game: number | null; live: number }

/** Each club gets its own crest colour from its name, so the list is easy to tell apart. */
const CRESTS = [['#1d5a8f', '#2a7a3f'], ['#7a3f8f', '#c0507a'], ['#8f5a1d', '#c9a227'], ['#1d7a7a', '#2a5a8f'], ['#3f7a2a', '#9fbf4f'], ['#8f2a3f', '#c96a27']]
const crest = (name: string) => CRESTS[[...name].reduce((n, ch) => n + ch.charCodeAt(0), 0) % CRESTS.length]
const initials = (name: string) => name.split(/\s+/).filter(w => /^[a-z0-9]/i.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?'

export function FindClubs() {
  const { call } = useMember()
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(t) }, [text])
  const r = useQuery({ queryKey: ['clubs', q], queryFn: () => call<ClubHit[]>('GET', `/api/clubs?q=${encodeURIComponent(q)}`), staleTime: 30_000 })
  const n = r.data?.length ?? 0
  return (
    <AccountShell>
      {/* a dark court-green banner with the search inside it */}
      <section className="rise-in relative -mx-4 overflow-hidden px-5 pb-6 pt-7 sm:mx-0 sm:rounded-[calc(var(--radius-card)+6px)]"
        style={{ background: 'radial-gradient(90% 120% at 100% 0%, rgba(210,248,117,.22), transparent 55%), linear-gradient(150deg, #0f2a1c 0%, #0a1d14 55%, #07140e 100%)' }}>
        <svg aria-hidden viewBox="0 0 400 200" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full opacity-[.18]">
          <g fill="none" stroke="#D2F875" strokeWidth="1.2">
            <rect x="210" y="22" width="170" height="156" rx="2" /><path d="M295 22 V178 M210 72 H380 M210 128 H380" />
          </g>
        </svg>
        <div className="relative">
          <p className="text-[0.75rem] font-bold uppercase tracking-[.16em] text-[#D2F875]">Club search</p>
          <h1 className="display mt-1 text-[2.75rem] leading-none text-[#EDF5EF]">Find a club</h1>
          <p className="mt-2 max-w-sm text-base text-[#B9CCBF]">Search by club name or town. Tap a club to see its games and join.</p>
          <label className="mt-5 flex min-h-14 items-center gap-3 rounded-full bg-white px-5 shadow-[0_10px_30px_rgba(0,0,0,.35)] ring-2 ring-transparent transition focus-within:ring-[#D2F875]">
            <Search size={22} aria-hidden className="shrink-0 text-[#3c5a47]" />
            <input value={text} onChange={e => setText(e.target.value)} placeholder="Club name or town" aria-label="Search clubs by name or town" autoFocus
              className="bare-input min-w-0 flex-1 border-0! bg-transparent! shadow-none! text-lg text-[#0b1a10] outline-none placeholder:text-[#7d8f83]" />
            {text && <button type="button" onClick={() => setText('')} aria-label="Clear search" className="-mr-2 flex size-10 items-center justify-center rounded-full text-[#3c5a47] hover:bg-black/5"><X size={20} /></button>}
          </label>
        </div>
      </section>

      <div className="mt-6">
        {r.isLoading ? <Spinner /> : r.isError ? <p className="card p-4 text-base text-err">{r.error instanceof Error ? r.error.message : 'Could not search right now.'}</p>
          : !n ? <Empty title={q ? 'No clubs found' : 'No clubs listed yet'} body={q ? 'Try another name or town.' : 'Clubs appear here once an organizer turns on club search in Settings.'} />
          : (<>
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-mute">{q ? `${n} ${n === 1 ? 'club matches' : 'clubs match'} "${q}"` : `${n} ${n === 1 ? 'club' : 'clubs'} on PickleHub`}</p>
            <ul className="space-y-3">
              {r.data!.map((c, i) => {
                const [c1, c2] = crest(c.name)
                return (
                  <li key={c.slug} className="rise-in" style={{ animationDelay: `${Math.min(i, 8) * 50}ms` }}>
                    <Link to={`/c/${c.slug}`} className="card group relative flex items-start gap-4 overflow-hidden p-4 transition duration-200 hover:-translate-y-0.5 hover:border-lime/60 hover:shadow-[var(--shadow-glow)]">
                      {!!c.live && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-lime" />}
                      <span className="display relative flex size-16 shrink-0 items-center justify-center rounded-2xl text-2xl text-white shadow-[inset_0_1px_0_rgba(255,255,255,.25),0_6px_16px_rgba(0,0,0,.25)]"
                        style={{ background: `linear-gradient(140deg, ${c1}, ${c2})` }}>
                        {initials(c.name)}
                        {!!c.live && <span className="absolute -right-1 -top-1 size-4 rounded-full border-2 border-surf bg-lime live-dot" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-lg font-bold leading-snug">{c.name}</span>
                        <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-sub">
                          {c.area && <span className="flex items-center gap-1.5"><MapPin size={15} aria-hidden />{c.area}</span>}
                          <span className="flex items-center gap-1.5"><Users size={15} aria-hidden />{c.members} {c.members === 1 ? 'member' : 'members'}</span>
                        </span>
                        {c.about && <span className="mt-1.5 line-clamp-2 block text-sm text-mute">{c.about}</span>}
                        <span className="mt-2.5 flex flex-wrap gap-2">
                          {!!c.live && <span className="flex items-center gap-1.5 rounded-full bg-lime/15 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-lime"><span className="live-dot size-1.5 rounded-full bg-lime" />Playing now</span>}
                          {c.next_game && <span className="flex items-center gap-1.5 rounded-full bg-elev px-2.5 py-1 text-xs font-semibold text-ink"><Calendar size={13} aria-hidden />{gameTime(c.next_game)}</span>}
                          <span className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-sub">
                            {c.join_policy === 'open' ? <><DoorOpen size={13} aria-hidden />Join right away</> : <><ShieldCheck size={13} aria-hidden />Club says yes first</>}
                          </span>
                        </span>
                      </span>
                      <span className="flex size-10 shrink-0 items-center justify-center self-center rounded-full bg-elev text-sub transition group-hover:bg-lime group-hover:text-on-lime"><ChevronRight size={20} aria-hidden /></span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </>)}
      </div>
    </AccountShell>
  )
}
