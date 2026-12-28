import { useState, type ReactNode } from 'react'
import { ChevronRight, HelpCircle } from 'lucide-react'
import { DIVISIONS, marginFactor, playerK, ratingChange } from '@/domain/elo'
import { useClub } from '@/lib/session'
import { Button, DivisionBadge, Sheet } from './ui'

/** A plain-words note on how rating points like +11 or -15 are worked out. Numbers come from this club's own settings. */
export function RatingsHelp({ variant = 'button', className = '', children }: { variant?: 'button' | 'card' | 'chip'; className?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const club = useClub()
  const s = club.data?.settings
  const k = s?.k_factor ?? 32
  const min = s?.min_rank_games ?? 10
  const steady = playerK(k, min, min), fresh = playerK(k, 0, min)
  const close = marginFactor(11, 9, 11), big = marginFactor(11, 2, 11)
  const even = ratingChange(1400, 1400, true, steady, close)
  const evenBig = ratingChange(1400, 1400, true, steady, big)
  const upset = ratingChange(1300, 1500, true, steady, close)
  const easy = ratingChange(1500, 1300, true, steady, close)
  const newEven = ratingChange(1400, 1400, true, fresh, close)
  const most = Math.round(fresh * 1.25)
  const row = 'flex items-center justify-between gap-3 rounded-[var(--radius-btn)] bg-ink/5 px-3 py-2'
  return (
    <>
      {variant === 'card' ? (
        <button type="button" onClick={() => setOpen(true)} className={`card flex w-full items-center gap-3 p-3 text-left transition hover:border-lime/50 ${className}`}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lime/15 text-lime"><HelpCircle size={19} aria-hidden /></span>
          <span className="min-w-0 flex-1"><span className="block font-semibold">How do points like +11 work?</span><span className="block text-sm text-sub">Tap to see how ratings go up and down</span></span>
          <ChevronRight size={18} className="shrink-0 text-mute" aria-hidden />
        </button>
      ) : variant === 'chip' ? (
        <button type="button" onClick={() => setOpen(true)} className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surf px-3 text-[0.8125rem] font-semibold text-lime transition hover:border-lime/50 ${className}`}>
          <HelpCircle size={15} aria-hidden />How it works
        </button>
      ) : <Button variant="ghost" size="sm" onClick={() => setOpen(true)}><HelpCircle size={16} />How ratings work</Button>}
      <Sheet open={open} onClose={() => setOpen(false)} title="How ratings work">
        <div className="space-y-4 text-[0.9375rem] leading-relaxed">
          {children}
          <p>Every player has a rating. It goes up when your team wins a ranked game and down when it loses. Numbers like <b className="text-lime">+16</b> or <b>-12</b> are rating points, not game points.</p>

          <section>
            <h3 className="mb-1 font-bold">How many points?</h3>
            <p className="text-sub">Three things decide it. Who you played, how big the win was, and how many ranked games you have played.</p>
            <ul className="mt-2 space-y-1.5 text-sub">
              <li><b className="text-ink">Who you played.</b> The app compares the two teams' average ratings. Beating a stronger team gives more points. Losing to a weaker team costs more.</li>
              <li><b className="text-ink">The score gap.</b> A bigger win moves more points, up to a limit. An 11 to 9 win counts a bit less, and a shutout counts a bit more.</li>
              <li><b className="text-ink">New players.</b> For their first {min} ranked games, ratings move faster so new players reach their real level sooner. After that, ratings move more steadily.</li>
            </ul>
            <p className="mt-3 text-sm font-semibold">Examples for a regular player</p>
            <ul className="mt-1.5 space-y-1.5">
              <li className={row}><span>Teams with about the same rating, win 11 to 9</span><b className="tnum text-lime">+{even}</b></li>
              <li className={row}><span>Teams with about the same rating, win 11 to 2</span><b className="tnum text-lime">+{evenBig}</b></li>
              <li className={row}><span>Beat a stronger team, 11 to 9</span><b className="tnum text-lime">+{upset}</b></li>
              <li className={row}><span>Beat a weaker team, 11 to 9</span><b className="tnum text-lime">+{easy}</b></li>
              <li className={row}><span>New player, teams with about the same rating, 11 to 9</span><b className="tnum text-lime">+{newEven}</b></li>
            </ul>
            <p className="mt-3 rounded-xl bg-lime/10 px-3 py-2 text-sm text-ink">Why only +{easy} for beating a weaker team? Your team was expected to win, so the win earns only a few points. If you lose to that team, you lose more points.</p>
            <p className="mt-2 text-sm text-mute">The stronger and weaker examples use teams 200 points apart. A loss takes away points the same way. Partners can get different points when one of them is still new. One game can move a rating by at most {most} points.</p>
          </section>

          <section>
            <h3 className="mb-1 font-bold">Who keeps score</h3>
            <ul className="list-disc space-y-1 pl-5 text-sub">
              <li>Players in a game can tap the points for their own game, if the club allows it.</li>
              <li>When the game ends, a player taps <b className="text-ink">Send score</b>. A player on the other team taps <b className="text-ink">Confirm</b>, and the score locks.</li>
              <li>If the score is wrong, tap <b className="text-ink">Not right</b>, fix it together, and send it again. After it locks, only an admin can fix it. Every change goes in the club log.</li>
            </ul>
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
            <p className="text-sub">New players start at {s?.rating_beginner ?? 1200} for Beginner, {s?.rating_novice ?? 1300} for Novice, {s?.rating_intermediate ?? 1400} for Intermediate and {s?.rating_advanced ?? 1600} for Advanced. Beginner is the starting level unless the organizer picks another. A player gets a place on Rankings after their first ranked game, with a New rating tag until they have played {min}.</p>
          </section>
        </div>
      </Sheet>
    </>
  )
}
