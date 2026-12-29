import { useState, type ReactNode } from 'react'
import { ChevronRight, HelpCircle } from 'lucide-react'
import { POINT_DEFAULTS, ROMAN } from '@/domain/elo'
import { LADDER } from '@/domain/stars'
import { useClub } from '@/lib/session'
import { Button, DivisionBadge, Sheet } from './ui'

/** A plain-words note on how rating points like +11 or -15 are worked out. Numbers come from this club's own settings. */
export function RatingsHelp({ variant = 'button', className = '', children }: { variant?: 'button' | 'card' | 'chip'; className?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const club = useClub()
  const s = club.data?.settings
  const min = s?.min_rank_games ?? 10
  const P = { ...POINT_DEFAULTS, ...(s ?? {}) }
  const row = 'flex items-center justify-between gap-3 rounded-[var(--radius-btn)] bg-ink/5 px-3 py-2'
  return (
    <>
      {variant === 'card' ? (
        <button type="button" onClick={() => setOpen(true)} className={`card flex w-full items-center gap-3 p-3 text-left transition hover:border-lime/50 ${className}`}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lime/15 text-lime"><HelpCircle size={19} aria-hidden /></span>
          <span className="min-w-0 flex-1"><span className="block font-semibold">How ranks and stars work</span><span className="block text-sm text-sub">Win for a star, lose one on a loss, fill the stars to move up</span></span>
          <ChevronRight size={18} className="shrink-0 text-mute" aria-hidden />
        </button>
      ) : variant === 'chip' ? (
        <button type="button" onClick={() => setOpen(true)} className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surf px-3 text-[0.8125rem] font-semibold text-lime transition hover:border-lime/50 ${className}`}>
          <HelpCircle size={15} aria-hidden />How it works
        </button>
      ) : <Button variant="ghost" size="sm" onClick={() => setOpen(true)}><HelpCircle size={16} />How ratings work</Button>}
      <Sheet open={open} onClose={() => setOpen(false)} title="How ranks work">
        <div className="space-y-4 text-[0.9375rem] leading-relaxed">
          {children}
          <p>Players see their rank and stars. Behind them, like a mobile game's hidden MMR, each player has a skill rating that only admins see. It picks fair teams, decides who counts as the stronger pair, and breaks ties on the same rank. Casual games never change either.</p>

          <section>
            <h3 className="mb-1 font-bold">Hidden skill rating: points for each ranked game</h3>
            <ul className="space-y-1.5">
              <li className={row}><span>Win</span><b className="tnum text-lime">+{P.pts_win}</b></li>
              <li className={row}><span>Loss</span><b className="tnum text-err">−{P.pts_loss}</b></li>
            </ul>
            <p className="mt-3 text-sm font-semibold">Extras, added on top</p>
            <ul className="mt-1.5 space-y-1.5">
              {P.pts_upset > 0 && <li className={row}><span>Upset win: you beat a pair rated {P.upset_gap}+ higher</span><b className="tnum text-lime">+{P.pts_upset}</b></li>}
              {P.pts_big_win > 0 && <li className={row}><span>Big win: you win by {P.big_win_by} or more</span><b className="tnum text-lime">+{P.pts_big_win}</b></li>}
              {P.pts_tough_loss > 0 && <li className={row}><span>Tough opponent: you lose to a pair rated {P.upset_gap}+ higher</span><b className="tnum text-lime">+{P.pts_tough_loss} back</b></li>}
              {P.pts_close_loss > 0 && <li className={row}><span>Close game: you lose by just 2</span><b className="tnum text-lime">+{P.pts_close_loss} back</b></li>}
            </ul>
            <p className="mt-3 rounded-xl bg-lime/10 px-3 py-2 text-sm text-ink">Example: your pair beats a stronger pair 11 to 4. Win +{P.pts_win} · Upset win +{P.pts_upset} · Big win +{P.pts_big_win} = +{P.pts_win + P.pts_upset + P.pts_big_win}. Admins can see each player's rating.</p>
            <p className="mt-2 text-sm text-mute">Everyone on a team gets the same points, new players too. "Stronger" compares the two pairs' average ratings before the game. A loss never turns into a gain.</p>
          </section>

          <section>
            <h3 className="mb-1 font-bold">Ranks</h3>
            <p className="text-sub">Ranks climb like a game ladder, with stars. A ranked win gives you a star and a loss takes one away. Beating a stronger pair gives a bonus star, and losing by just 2 points keeps your star. Fill a division's stars, then win once more to move up and start the next one with 1 star. A loss at 0 stars drops you a division, but never into a lower tier. Rating points still pick fair teams and break ties.</p>
            <ul className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {LADDER.map(d => (
                <li key={d.tier} className="flex items-center gap-2 rounded-[var(--radius-btn)] bg-ink/5 px-2.5 py-1.5 text-sm">
                  <DivisionBadge division={d.tier} size="sm" />
                  <span><b>{d.tier}</b><span className="block text-xs text-mute">{d.divs ? `${ROMAN[d.divs]} to ${ROMAN[1]} · ${d.stars} stars each` : 'stars keep adding up'}</span></span>
                </li>
              ))}
            </ul>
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
            <h3 className="mb-1 font-bold">New players</h3>
            <p className="text-sub">New players start at {s?.rating_beginner ?? 1200} for Beginner, {s?.rating_novice ?? 1300} for Novice, {s?.rating_intermediate ?? 1400} for Intermediate and {s?.rating_advanced ?? 1600} for Advanced. Beginner is the starting level unless the organizer picks another. A player gets a place on Rankings after their first ranked game. A New tag shows until they have played {min}, but their points are the same as everyone's.</p>
          </section>
        </div>
      </Sheet>
    </>
  )
}
