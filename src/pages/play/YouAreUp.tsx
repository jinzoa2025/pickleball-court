import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Footprints } from 'lucide-react'
import type { PlayerRow } from '@/lib/model'
import { Avatar, Button } from '@/components/ui'
import { PickleBall } from '@/components/PickleBall'
import { confetti } from '@/components/Confetti'

export interface MyCall { matchId: string; court: string; myTeam: 'A' | 'B'; teams: { A: PlayerRow[]; B: PlayerRow[] }; assignedAt: number }

const SEEN = 'ph-called'

/**
 * The moment a player is called to a court: a full screen card with the court, partner and opponents,
 * a buzz and a burst of confetti. Shown once per match, and only if the call is fresh.
 */
export function YouAreUp({ call }: { call: MyCall | null }) {
  const [show, setShow] = useState<MyCall | null>(null)
  const first = useRef(true)
  useEffect(() => {
    const wasFirst = first.current
    first.current = false
    if (!call) { setShow(null); return }
    const seen = sessionStorage.getItem(SEEN)
    if (seen === call.matchId) return
    // opening the app a while after being called shows the court card on the page instead
    if (wasFirst && Date.now() - call.assignedAt > 3 * 60_000) { sessionStorage.setItem(SEEN, call.matchId); return }
    sessionStorage.setItem(SEEN, call.matchId)
    setShow(call)
    navigator.vibrate?.([60, 50, 60, 50, 160])
    setTimeout(() => confetti({ y: 0.3, count: 140 }), 250)
    const t = setTimeout(() => setShow(null), 20_000)
    return () => clearTimeout(t)
  }, [call?.matchId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!show) return null
  const mine = show.teams[show.myTeam], theirs = show.teams[show.myTeam === 'A' ? 'B' : 'A']
  return createPortal(
    <div className="up-backdrop fixed inset-0 z-[70] flex items-center justify-center bg-bg/80 p-5 backdrop-blur-md" role="alertdialog" aria-modal aria-label={`You're up on ${show.court}`} onClick={() => setShow(null)}>
      <div className="up-card card relative w-full max-w-sm overflow-hidden border-lime/50 p-6 text-center shadow-[var(--shadow-glow)]" onClick={e => e.stopPropagation()}>
        <div className="up-rays pointer-events-none absolute inset-0" aria-hidden />
        <div className="relative">
          <span className="up-ball inline-flex"><PickleBall size={44} /></span>
          <div className="eyebrow mt-3">You're up!</div>
          <div className="up-court display mt-1 text-[3.5rem] leading-none text-lime">{show.court}</div>
          <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <TeamBox players={mine} team={show.myTeam} label="Your team" />
            <span className="display text-lg text-mute">VS</span>
            <TeamBox players={theirs} team={show.myTeam === 'A' ? 'B' : 'A'} label="Opponents" delay={180} />
          </div>
          <Button size="lg" className="btn-shine mt-6 w-full" onClick={() => setShow(null)}><Footprints size={18} />On my way</Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function TeamBox({ players, team, label, delay = 0 }: { players: PlayerRow[]; team: 'A' | 'B'; label: string; delay?: number }) {
  return (
    <div className={`up-team min-w-0 rounded-[var(--radius-btn)] border p-2 ${team === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'}`} style={{ animationDelay: `${300 + delay}ms` }}>
      <div className={`text-[0.625rem] font-bold uppercase tracking-[.12em] ${team === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>{label}</div>
      {players.map(p => (
        <div key={p.id} className="mt-1.5 flex items-center gap-1.5">
          <Avatar name={p.display_name} photo={p.photo_key} team={team} size={24} zoom={false} />
          <span className="min-w-0 truncate text-left text-[0.8125rem] font-medium">{p.display_name.split(' ')[0]}</span>
        </div>
      ))}
    </div>
  )
}
