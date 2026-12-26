import { Link } from 'react-router-dom'
import { ChevronRight, Medal, Trophy } from 'lucide-react'
import { T_FORMAT_LABEL } from '@/domain/tournament'
import { can, useAuth } from '@/lib/session'
import { useTournaments, type TSummary } from '@/lib/tournament'

/** On the Play page: tournaments being played right now up top, or a quiet link to all tournaments. */
export function TournamentEntry({ where }: { where: 'top' | 'bottom' }) {
  const { auth } = useAuth()
  const list = useTournaments()
  const running = (list.data ?? []).filter(t => t.phase !== 'done')
  if (where === 'top') {
    if (!running.length) return null
    return (
      <section aria-label="Tournaments on now" className="space-y-2">
        <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-lime"><Medal size={16} aria-hidden />{running.length === 1 ? 'Tournament on now' : 'Tournaments on now'}</h2>
        {running.slice(0, 3).map(t => <TournamentCard key={t.id} t={t} compact />)}
      </section>
    )
  }
  if (running.length || (!list.data?.length && !can(auth?.role, 'admin'))) return null
  return (
    <Link to="/tournaments" className="card flex min-h-14 items-center gap-3 px-4 py-3 transition hover:border-lime/50">
      <Medal size={20} className="shrink-0 text-lime" aria-hidden />
      <span className="min-w-0 flex-1"><span className="block text-base font-semibold">Tournaments</span><span className="block text-sm text-sub">{list.data?.length ? 'Brackets, groups and results' : 'Run round robin groups and brackets'}</span></span>
      <ChevronRight size={20} className="shrink-0 text-sub" aria-hidden />
    </Link>
  )
}

export const PHASE_LABEL: Record<TSummary['phase'], string> = { groups: 'Groups', groups_done: 'Groups done', bracket: 'Bracket', done: 'Finished' }

export function TournamentCard({ t, compact }: { t: TSummary; compact?: boolean }) {
  return (
    <Link to={`/tournaments/${t.id}`} className={`card flex items-center gap-3 transition hover:border-lime/50 ${compact ? 'px-3.5 py-3' : 'p-4'}`}>
      <span className={`flex size-11 shrink-0 items-center justify-center rounded-full ${t.phase === 'done' ? 'bg-gold/15 text-gold' : 'bg-lime/12 text-lime'}`}><Trophy size={20} aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold">{t.name}</span>
        <span className="block text-sm text-sub">{t.phase === 'done' && t.champion ? `Champion: ${t.champion}` : `${PHASE_LABEL[t.phase]} · ${t.teams} teams`}</span>
        {!compact && <span className="block truncate text-xs text-mute">{T_FORMAT_LABEL[t.format]}</span>}
        {t.live > 0 && <span className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-lime"><span className="live-dot size-1.5 rounded-full bg-lime" />{t.live} playing now</span>}
      </span>
      <ChevronRight size={20} className="shrink-0 text-sub" aria-hidden />
    </Link>
  )
}

