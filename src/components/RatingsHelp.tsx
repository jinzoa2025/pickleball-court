import { useState } from 'react'
import { ChevronRight, HelpCircle } from 'lucide-react'
import { DIVISIONS, eloDelta } from '@/domain/elo'
import { useClub } from '@/lib/session'
import { Button, DivisionBadge, Sheet } from './ui'

/** A plain-words note on how rating points like +11 or -15 are worked out. Numbers come from this club's own settings. */
export function RatingsHelp({ variant = 'button', className = '' }: { variant?: 'button' | 'card'; className?: string }) {
  const [open, setOpen] = useState(false)
  const club = useClub()
  const s = club.data?.settings
  const k = s?.k_factor ?? 32
  const min = s?.min_rank_games ?? 10
  const even = eloDelta(1400, 1400, true, k)
  const upset = eloDelta(1300, 1500, true, k)
  const easy = eloDelta(1500, 1300, true, k)
  return (
    <>
      {variant === 'card' ? (
        <button type="button" onClick={() => setOpen(true)} className={`card flex w-full items-center gap-3 p-3 text-left transition hover:border-lime/50 ${className}`}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lime/15 text-lime"><HelpCircle size={19} aria-hidden /></span>
          <span className="min-w-0 flex-1"><span className="block font-semibold">How do points like +11 work?</span><span className="block text-sm text-sub">Tap to see how ratings go up and down</span></span>
          <ChevronRight size={18} className="shrink-0 text-mute" aria-hidden />
        </button>
      ) : <Button variant="ghost" size="sm" onClick={() => setOpen(true)}><HelpCircle size={16} />How ratings work</Button>}
      <Sheet open={open} onClose={() => setOpen(false)} title="How ratings work">
        <div className="space-y-4 text-[0.9375rem] leading-relaxed">
          <p>Every player has a rating. It goes up when your team wins a ranked game and down when it loses. Numbers like <b className="text-lime">+16</b> or <b>-12</b> are rating points, not game points.</p>

          <section>
            <h3 className="mb-1 font-bold">How many points?</h3>
            <p className="text-sub">Before the game, the app adds up each team's ratings and compares them. The winners gain points, and the losers lose the same number.</p>
            <ul className="mt-2 space-y-1.5">
              <li className="flex items-center justify-between gap-3 rounded-[var(--radius-btn)] bg-ink/5 px-3 py-2"><span>Two even teams</span><b className="tnum text-lime">+{even}</b></li>
              <li className="flex items-center justify-between gap-3 rounded-[var(--radius-btn)] bg-ink/5 px-3 py-2"><span>You beat a stronger team</span><b className="tnum text-lime">+{upset}</b></li>
              <li className="flex items-center justify-between gap-3 rounded-[var(--radius-btn)] bg-ink/5 px-3 py-2"><span>You beat a weaker team</span><b className="tnum text-lime">+{easy}</b></li>
            </ul>
            <p className="mt-2 text-sm text-mute">The examples use teams 200 points apart. The most a game can give is {k} points. The final score, like 11-3 or 12-10, does not change the points.</p>
          </section>

          <section>
            <h3 className="mb-1 font-bold">Casual games</h3>
            <p className="text-sub">Casual games are just for fun. They never change anyone's rating.</p>
          </section>

          <section>
            <h3 className="mb-1 font-bold">Levels</h3>
            <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {DIVISIONS.map((d, i) => {
                const next = DIVISIONS[i + 1]
                return (
                  <li key={d.name} className="flex items-center gap-2 rounded-[var(--radius-btn)] bg-ink/5 px-2.5 py-1.5 text-sm">
                    <DivisionBadge division={d.name} size="sm" />
                    <span><b>{d.name}</b><span className="block text-xs text-mute">{d.min === -Infinity ? `below ${next!.min}` : next ? `${d.min} to ${next.min - 1}` : `${d.min} and up`}</span></span>
                  </li>
                )
              })}
            </ul>
          </section>

          <section>
            <h3 className="mb-1 font-bold">New players</h3>
            <p className="text-sub">New players start at {s?.rating_beginner ?? 1200} for beginners, {s?.rating_intermediate ?? 1400} for intermediate and {s?.rating_advanced ?? 1600} for advanced. A player appears on the Rankings list after {min} ranked games.</p>
          </section>
        </div>
      </Sheet>
    </>
  )
}
