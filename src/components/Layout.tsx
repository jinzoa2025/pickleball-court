import { Link, NavLink, Outlet } from 'react-router-dom'
import { History, Settings, ShieldCheck, Trophy, Users, Zap, WifiOff, FlaskConical, UserRound, Search, Monitor, MessageCircle, Medal, Globe } from 'lucide-react'
import { useChatUnread } from '@/lib/chat'
import { useEffect, useState } from 'react'
import { Logo } from './ui'
import { can, useAuth, useClub } from '@/lib/session'
import { InstallEntry } from './Install'
import { useMe } from '@/lib/member'
import { loadOutbox } from '@/lib/outbox'
import { useToast } from './Toast'
import { CloudUpload } from 'lucide-react'
import { RoleBadge, ROLE_LOOK } from './RoleBadge'
import type { Role } from '@/domain/types'

const NAV = [
  { to: '/play', label: 'Play', icon: Zap },
  { to: '/players', label: 'Players', icon: Users },
  { to: '/rankings', label: 'Rankings', icon: Trophy },
  { to: '/history', label: 'History', icon: History },
  { to: '/settings', label: 'Settings', icon: Settings },
]
const ADMIN = { to: '/admin', label: 'Admin', icon: ShieldCheck }
const CHAT = { to: '/chat', label: 'Chat', icon: MessageCircle }
const TOURNEY = { to: '/tournaments', label: 'Tournaments', icon: Medal }

export function useOnline() {
  const [on, setOn] = useState(navigator.onLine)
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false)
    addEventListener('online', a); addEventListener('offline', b)
    return () => { removeEventListener('online', a); removeEventListener('offline', b) }
  }, [])
  return on
}

/** Changes saved on this device that the club server does not have yet. */
export function usePending(clubId?: string) {
  const [n, setN] = useState(() => (clubId ? loadOutbox(clubId).length : 0))
  useEffect(() => {
    if (!clubId) return
    setN(loadOutbox(clubId).length)
    const on = () => setN(loadOutbox(clubId).length)
    window.addEventListener('ph:outbox', on); window.addEventListener('storage', on)
    return () => { window.removeEventListener('ph:outbox', on); window.removeEventListener('storage', on) }
  }, [clubId])
  return n
}

export function Layout() {
  const { auth } = useAuth()
  const club = useClub()
  const online = useOnline()
  const pending = usePending(auth?.backend === 'cloud' ? auth.club.id : undefined)
  const toast = useToast()
  useEffect(() => {
    const on = (e: Event) => { const n = (e as CustomEvent<number>).detail; toast.show(`${n} ${n === 1 ? 'change' : 'changes'} saved offline could not be sent, because the game changed on another device. The screen now shows the club’s latest.`, 'error') }
    window.addEventListener('ph:outbox-failed', on)
    return () => window.removeEventListener('ph:outbox-failed', on)
  }, [toast])
  // the site owner gets Site admin in the menu, so it is never hidden away
  const owner = !!useMe().data?.site_admin
  const live = !!club.data?.live
  // the big-screen board: open for everyone once the club turns it on; admins see where to turn it on
  const boardOn = !!club.data?.club.public_visibility
  const boardTo = boardOn && club.data ? `/c/${club.data.club.slug}/board` : can(auth?.role, 'admin') ? '/settings' : null
  const name = club.data?.club.name ?? auth?.club.name ?? 'PickleHub'
  // owners and admins get a Club admin tab next to Settings
  const nav = can(auth?.role, 'admin') ? [...NAV.slice(0, 4), ADMIN, NAV[4]] : NAV
  // people waiting for a yes show as a number on the Admin tab, so nobody is left waiting
  const asking = can(auth?.role, 'admin') ? club.data?.join_requests.length ?? 0 : 0
  // the chat sits in the side menu on big screens and as an icon in the top bar on phones
  const chatOn = club.data?.settings.chat_on !== 0
  const unread = useChatUnread()
  // tournaments sit in the side menu on big screens; on phones the Play page links to them
  const side = [nav[0], TOURNEY, ...(chatOn ? [CHAT] : []), ...nav.slice(1)]
  const dot = <span className="chat-dot size-2 rounded-full bg-lime" aria-label="New messages" />
  const badge = (to: string) => to === '/admin' && asking > 0
    ? <span className="tnum ml-auto rounded-full bg-lime px-1.5 text-[0.75rem] font-bold leading-5 text-on-lime" aria-label={`${asking} want to join`}>{asking}</span>
    : to === '/chat' && unread ? <span className="ml-auto">{dot}</span> : null
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="side-nav sticky top-0 hidden h-dvh flex-col border-r border-line bg-nav px-3 py-5 lg:flex">
        <div className="mb-7 flex items-center gap-2.5 px-2"><Logo size={34} /><span className="display text-[1.375rem] text-ink">PickleHub</span></div>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {side.map(({ to, label, icon: I }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-[var(--radius-btn)] px-3 text-[0.9375rem] font-medium transition ${isActive ? 'bg-elev text-lime shadow-[var(--shadow-glow)]' : 'text-sub hover:bg-ink/5 hover:text-ink'}`}>
              <I size={19} aria-hidden />{label}{badge(to)}
            </NavLink>
          ))}
        </nav>
        <div className="mt-6 flex flex-col gap-1 border-t border-line pt-4">
          {boardTo && <Link to={boardTo} className="flex min-h-11 items-center gap-3 rounded-[var(--radius-btn)] px-3 text-[0.9375rem] font-medium text-sub hover:bg-ink/5 hover:text-ink"><Monitor size={19} aria-hidden />Live board{!boardOn && <span className="ml-auto text-[0.6875rem] text-mute">Off</span>}</Link>}
          <Link to="/find" className="flex min-h-11 items-center gap-3 rounded-[var(--radius-btn)] px-3 text-[0.9375rem] font-medium text-sub hover:bg-ink/5 hover:text-ink"><Search size={19} aria-hidden />Find clubs</Link>
          <Link to="/me" className="flex min-h-11 items-center gap-3 rounded-[var(--radius-btn)] px-3 text-[0.9375rem] font-medium text-sub hover:bg-ink/5 hover:text-ink"><UserRound size={19} aria-hidden />My profile</Link>
          <InstallEntry variant="nav" />
          {owner && <Link to="/site" className="flex min-h-11 items-center gap-3 rounded-[var(--radius-btn)] px-3 text-[0.9375rem] font-semibold text-ink hover:bg-ink/5"><Globe size={19} aria-hidden />Site admin</Link>}
        </div>
        <div className="mt-auto px-2 text-xs text-mute">
          <div className="truncate text-sub">{name}</div>
          <div className="mt-1.5 flex min-w-0 items-center gap-2"><RoleBadge role={auth?.role} size="xs" /><span className="truncate">{auth?.label}</span></div>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="top-bar safe-t sticky top-0 z-30 border-b border-line/70 bg-bg/90 backdrop-blur-md lg:hidden">
          <div className="flex h-14 items-center gap-2.5 px-4 max-[420px]:gap-1.5 max-[420px]:px-3">
            <Logo size={28} />
            <Link to={can(auth?.role, 'admin') ? '/admin' : '/settings'} className="flex min-w-0 flex-1 flex-col justify-center leading-tight" aria-label={`${name}, signed in as ${ROLE_LOOK[(auth?.role ?? 'player') as Role]?.label ?? 'Player'}`}>
              <span className="truncate text-[0.9375rem] font-semibold">{name}</span>
              <span className="mt-0.5 flex"><RoleBadge role={auth?.role} size="xs" /></span>
            </Link>
            {live && <span className="flex shrink-0 items-center gap-1.5 rounded-[4px] bg-lime/10 px-2 py-1 text-[0.6875rem] font-bold uppercase tracking-wider text-lime max-[420px]:px-1.5" title="A session is live"><span className="live-dot size-1.5 rounded-full bg-lime" /><span className="max-[420px]:sr-only">Live</span></span>}
            {owner && <Link to="/site" aria-label="Site admin" className="flex size-11 items-center justify-center"><span className="flex size-8 items-center justify-center rounded-full bg-ink text-bg"><Globe size={16} aria-hidden /></span></Link>}
            {chatOn && <Link to="/chat" aria-label={unread ? 'Club chat, new messages' : 'Club chat'} className="relative flex size-11 items-center justify-center rounded-full text-sub hover:text-ink"><MessageCircle size={21} />{unread && <span className="absolute right-2 top-2">{dot}</span>}</Link>}
            {boardOn && boardTo && <Link to={boardTo} aria-label="Live board" className="flex size-11 items-center justify-center rounded-full text-sub hover:text-ink"><Monitor size={20} /></Link>}
            <InstallEntry variant="icon" />
            <Link to="/me" aria-label="My profile" className="-mr-2 flex size-11 items-center justify-center rounded-full text-sub hover:text-ink"><UserRound size={21} /></Link>
          </div>
        </header>
        {auth?.backend === 'demo' && (
          <div className="flex items-center gap-2 border-b border-line bg-info-bg px-4 py-2 text-xs text-ink"><FlaskConical size={14} aria-hidden />Demo data on this device. Nothing is sent to a server.</div>
        )}
        {!online ? (
          <div role="status" className="flex items-center gap-2 border-b border-warn/30 bg-warn-bg px-4 py-2 text-xs text-warn"><WifiOff size={14} className="shrink-0" aria-hidden />
            <span>You are offline. Scores, finished games and check ins save on this phone{pending ? ` (${pending} waiting)` : ''} and send when you reconnect.</span></div>
        ) : pending > 0 && (
          <div role="status" className="flex items-center gap-2 border-b border-line bg-info-bg px-4 py-2 text-xs text-ink"><CloudUpload size={14} className="shrink-0" aria-hidden />Sending {pending} {pending === 1 ? 'change' : 'changes'} saved on this phone…</div>
        )}
        <main className="mx-auto w-full max-w-[1180px] xl:max-w-[1320px] px-4 pb-[calc(96px+env(safe-area-inset-bottom))] pt-4 lg:px-8 lg:pb-12 lg:pt-7">
          <Outlet />
        </main>
      </div>

      <BottomNav />
    </div>
  )
}

/** The phone menu at the bottom of every club page. The account pages (My profile, Find clubs, Site admin) show it too while a club is open. */
export function BottomNav() {
  const { auth } = useAuth()
  const club = useClub()
  const nav = can(auth?.role, 'admin') ? [...NAV.slice(0, 4), ADMIN, NAV[4]] : NAV
  const asking = can(auth?.role, 'admin') ? club.data?.join_requests.length ?? 0 : 0
  return (
    <nav aria-label="Main" className="bottom-nav safe-b fixed inset-x-0 bottom-0 z-40 border-t border-line bg-nav/95 backdrop-blur-md lg:hidden">
      <div className={`mx-auto grid max-w-md ${nav.length > 5 ? 'grid-cols-6' : 'grid-cols-5'}`}>
        {nav.map(({ to, label, icon: I }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `flex min-h-[60px] flex-col items-center justify-center gap-1 text-[0.6875rem] font-medium ${isActive ? 'text-lime' : 'text-sub'}`}>
            {({ isActive }) => (<>
              <span className={`relative flex h-7 w-12 items-center justify-center rounded-full transition ${isActive ? 'bg-lime/12' : ''}`}><I size={20} aria-hidden />
                {to === '/admin' && asking > 0 && <span className="tnum absolute -right-0.5 -top-1 min-w-5 rounded-full bg-lime px-1 text-center text-[0.6875rem] font-bold leading-5 text-on-lime">{asking}</span>}</span>{label}
            </>)}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
