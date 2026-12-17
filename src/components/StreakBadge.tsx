import { Flame, Sprout } from 'lucide-react'
import { streakText, type Streak } from '@/domain/streak'

/** A small chip: "3 wins in a row", or a kind word after a few losses. */
export function StreakChip({ s }: { s: Streak }) {
  const win = s.kind === 'win'
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${win ? 'bg-lime/15 text-lime' : 'bg-elev text-sub'}`}>
      {win ? <Flame size={13} aria-hidden /> : <Sprout size={13} aria-hidden />}{win ? `${s.count} wins in a row` : `${s.count} tough games`}
    </span>
  )
}

/** A card for the player's own page: the streak in big words with a short line under it. */
export function StreakCard({ s, club }: { s: Streak; club?: string }) {
  const win = s.kind === 'win'
  const t = streakText(s)
  return (
    <div className={`card rise-in relative flex items-center gap-3 overflow-hidden p-3.5 ${win ? 'border-lime/40' : ''}`}>
      {win && <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_120%_at_0%_50%,rgba(210,248,117,0.14),transparent_70%)]" />}
      <span className={`relative flex size-11 shrink-0 items-center justify-center rounded-full ${win ? 'bg-lime/20 text-lime' : 'bg-elev text-sub'}`}>
        {win ? <Flame size={22} className="streak-flame" aria-hidden /> : <Sprout size={22} aria-hidden />}
      </span>
      <div className="relative min-w-0 flex-1">
        <div className="text-lg font-bold leading-tight">{t.title}</div>
        <div className="text-sm text-sub">{club ? `${club}. ` : ''}{t.body}</div>
      </div>
    </div>
  )
}
