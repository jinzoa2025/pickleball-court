import { useState } from 'react'
import { HelpCircle } from 'lucide-react'
import { Button, Sheet } from './ui'

/** Plain words on how a draw picks players and teams: the ways teams are made, the formats and the draw buttons. */
export const FORMAT_HINT = {
  open: 'Anyone can play with anyone.',
  mixed: 'Each team has 1 man and 1 woman.',
  mens: 'Four men on court.',
  womens: 'Four women on court.',
  gender_separated: 'Men play men and women play women. They take turns by who waited longest.',
} as const

const Row = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <li className="rounded-[var(--radius-btn)] bg-ink/5 px-3 py-2"><b>{name}</b><span className="block text-sub">{children}</span></li>
)

export function DrawHelp({ label = 'How draws work', className = '' }: { label?: string; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="ghost" size="sm" className={className} aria-label="How draws work" title="How draws work" onClick={() => setOpen(true)}><HelpCircle size={16} />{label}</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="How draws work">
        <div className="space-y-4 text-[0.9375rem] leading-relaxed">
          <section>
            <h3 className="mb-1 font-bold">Who plays next</h3>
            <p className="text-sub">The line is fair. Players who waited longest go first. If two waited the same, the one with fewer games goes first. Someone who was passed over goes first next time.</p>
          </section>
          <section>
            <h3 className="mb-1.5 font-bold">How teams are made</h3>
            <ul className="space-y-1.5">
              <Row name="Balanced open play">The two teams are close in skill, and the app tries not to repeat the same partners.</Row>
              <Row name="Competitive open play">The closest possible teams. Skill matters most, even if partners repeat.</Row>
              <Row name="Pure random">Partners are picked at random. Skill is not used.</Row>
            </ul>
          </section>
          <section>
            <h3 className="mb-1.5 font-bold">Formats</h3>
            <ul className="space-y-1.5">
              <Row name="Open doubles">{FORMAT_HINT.open}</Row>
              <Row name="Mixed doubles">{FORMAT_HINT.mixed}</Row>
              <Row name="Men's or Women's doubles">Four men, or four women.</Row>
              <Row name="Same-gender doubles">{FORMAT_HINT.gender_separated}</Row>
            </ul>
          </section>
          <section>
            <h3 className="mb-1.5 font-bold">The buttons</h3>
            <ul className="space-y-1.5">
              <Row name="Draw teams">Takes the next 4 in line and makes the fairest teams.</Row>
              <Row name="Swap partners">Same 4 players, new partners. Tap again to see every way to pair them. Less even pairings show in the bar.</Row>
              <Row name="Re-draw names">Picks 4 other names, but only from players with the same place in line. Nobody who waited longer is skipped.</Row>
              <Row name="Change players">Pick the players and teams yourself.</Row>
            </ul>
          </section>
        </div>
      </Sheet>
    </>
  )
}
