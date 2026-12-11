import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Search, UserRound } from 'lucide-react'
import { Logo } from '@/components/ui'
import { useAuth } from '@/lib/session'

/** The frame for player pages that work with or without a club sign-in. */
export function AccountShell({ children, back }: { children: ReactNode; back?: { to: string; label: string } }) {
  const { auth } = useAuth()
  const home = back ?? (auth ? { to: '/play', label: auth.club.name } : { to: '/', label: 'Home' })
  return (
    <div className="min-h-dvh">
      <header className="safe-t sticky top-0 z-30 border-b border-line/70 bg-bg/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-4">
          <Link to={home.to} className="flex min-h-11 min-w-0 items-center gap-2 text-sm text-sub hover:text-ink"><ArrowLeft size={18} aria-hidden /><span className="truncate">{home.label}</span></Link>
          <span className="flex-1" />
          <Link to="/find" className="flex min-h-11 items-center gap-1.5 rounded-[6px] px-2 text-sm text-sub hover:text-ink"><Search size={17} aria-hidden />Find clubs</Link>
          <Link to="/me" className="flex min-h-11 items-center gap-1.5 rounded-[6px] px-2 text-sm text-sub hover:text-ink"><UserRound size={17} aria-hidden />Me</Link>
        </div>
      </header>
      <main className="fade-in mx-auto w-full max-w-2xl px-4 pb-16 pt-5">{children}</main>
      <footer className="flex items-center justify-center gap-2 pb-8 text-xs text-mute"><Logo size={18} />PickleHub</footer>
    </div>
  )
}

export const gameTime = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms)
export const endTime = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms)
