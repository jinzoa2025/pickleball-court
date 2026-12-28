import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Search, UserRound } from 'lucide-react'
import { Logo } from '@/components/ui'
import { useAuth } from '@/lib/session'
import { BottomNav } from '@/components/Layout'

/** The frame for player pages that work with or without a club sign-in. */
/** noNav: the page has its own bar at the bottom (the sign-up page), so the club menu stays away. */
export function AccountShell({ children, back, noNav }: { children: ReactNode; back?: { to: string; label: string }; noNav?: boolean }) {
  const { auth } = useAuth()
  const home = back ?? (auth ? { to: '/play', label: auth.club.name } : { to: '/', label: 'Home' })
  return (
    <div className="relative min-h-dvh overflow-x-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-0 h-72 bg-[radial-gradient(60%_100%_at_15%_0%,rgba(210,248,117,0.10),transparent_70%)]" />
      <header className="safe-t sticky top-0 z-30 border-b border-line/70 bg-bg/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-4">
          <Link to={home.to} className="flex min-h-11 min-w-0 items-center gap-2 text-sm text-sub hover:text-ink"><ArrowLeft size={18} aria-hidden /><span className="truncate">{home.label}</span></Link>
          <span className="flex-1" />
          <Link to="/find" className="flex min-h-11 items-center gap-1.5 rounded-[var(--radius-btn)] px-2 text-sm text-sub hover:text-ink"><Search size={17} aria-hidden />Find clubs</Link>
          <Link to="/me" className="flex min-h-11 items-center gap-1.5 rounded-[var(--radius-btn)] px-2 text-sm text-sub hover:text-ink"><UserRound size={17} aria-hidden />Me</Link>
        </div>
      </header>
      <main className="fade-in relative mx-auto w-full max-w-2xl px-4 pb-10 pt-5">{children}</main>
      <footer className={`relative mx-auto max-w-2xl px-4 ${auth && !noNav ? 'pb-28 lg:pb-8' : noNav ? 'pb-28' : 'pb-8'}`}>
        <CourtLines />
        <p className="mt-4 flex items-center justify-center gap-2 text-xs text-mute"><Logo size={18} />PickleHub · Every point counts</p>
      </footer>
      {auth && !noNav && <BottomNav />}
    </div>
  )
}

export const gameTime = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms)
export const endTime = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms)

/** A small court drawn in lines, with a ball bouncing across the net. */
function CourtLines() {
  return (
    <svg viewBox="0 0 400 120" className="mx-auto block w-full max-w-md" aria-hidden>
      <defs>
        <linearGradient id="court-fade" x1="0" x2="1">
          <stop offset="0" stopColor="#D2F875" stopOpacity="0" /><stop offset=".5" stopColor="#D2F875" stopOpacity=".45" /><stop offset="1" stopColor="#D2F875" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="ball-glow"><stop offset="0" stopColor="#E8FF3A" stopOpacity=".55" /><stop offset="1" stopColor="#E8FF3A" stopOpacity="0" /></radialGradient>
      </defs>
      <g fill="none" stroke="url(#court-fade)" strokeWidth="1.5">
        <path d="M60 100 L110 30 L290 30 L340 100 Z" />
        <path d="M85 65 L315 65" />
        <path d="M200 30 L200 50 M200 80 L200 100" />
        <path d="M75 78 L325 78 M95 52 L305 52" strokeDasharray="3 4" />
      </g>
      <path d="M78 66 L322 66" stroke="#EDF5EF" strokeOpacity=".35" strokeWidth="3" />
      <g className="court-ball">
        <circle r="14" fill="url(#ball-glow)" />
        <circle r="5" fill="#E8FF3A" />
        <circle r="1.1" cx="-1.6" cy="-1.4" fill="#3b4708" /><circle r="1.1" cx="1.8" cy="1.2" fill="#3b4708" />
      </g>
    </svg>
  )
}
