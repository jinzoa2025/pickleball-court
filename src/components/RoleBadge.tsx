import type { CSSProperties } from 'react'
import { ClipboardPen, Crown, Globe, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react'
import type { Role } from '@/domain/types'

/** One look per role, so the club owner, an admin, a scorer and a player never look alike. */
export const ROLE_LOOK: Record<Role, { label: string; icon: LucideIcon; chip: string; style?: CSSProperties; can: string[] }> = {
  owner: {
    label: 'Owner', icon: Crown, chip: 'font-extrabold shadow-[0_2px_10px_-4px_rgba(217,169,58,.8)]',
    style: { background: 'linear-gradient(135deg,#FBE08A,#C8901F)', color: '#3A2600' },
    can: ['Everything an admin can do', 'Give out admin codes', 'Turn admin codes off'],
  },
  admin: {
    label: 'Admin', icon: ShieldCheck, chip: 'bg-lime text-on-lime font-bold',
    can: ['Run sessions, the draw and courts', 'Add, edit and remove players', 'Say yes to join requests and give scorer codes'],
  },
  scorer: {
    label: 'Scorer', icon: ClipboardPen, chip: 'border border-team-b-line bg-team-b text-team-b-ink font-bold',
    can: ['Check players in and out', 'Enter and fix scores'],
  },
  player: {
    label: 'Player', icon: UserRound, chip: 'border border-line bg-elev text-sub font-semibold',
    can: ['See the line, courts, rankings and history'],
  },
}

export function RoleBadge({ role, size = 'sm', className = '' }: { role: Role | string | undefined; size?: 'xs' | 'sm' | 'md'; className?: string }) {
  const r = ROLE_LOOK[(role as Role) in ROLE_LOOK ? (role as Role) : 'player']
  const I = r.icon
  const sz = size === 'xs' ? 'h-[18px] gap-0.5 px-1.5 text-[0.625rem]' : size === 'md' ? 'h-7 gap-1.5 px-3 text-[0.8125rem]' : 'h-[22px] gap-1 px-2 text-[0.6875rem]'
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full uppercase tracking-wider ${sz} ${r.chip} ${className}`} style={r.style}>
      <I size={size === 'md' ? 14 : size === 'xs' ? 10 : 12} strokeWidth={2.5} aria-hidden />{r.label}
    </span>
  )
}

/** The site owner of PickleHub itself: dark, with a globe, so it never looks like a club owner's crown. */
export function SiteAdminBadge({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex h-[22px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-ink px-2 text-[0.6875rem] font-bold uppercase tracking-wider text-bg ${className}`}>
      <Globe size={12} strokeWidth={2.5} aria-hidden />Site admin
    </span>
  )
}

/** A card that says plainly which role this device is signed in with and what that role can do. */
export function RoleCard({ role, label, club }: { role: Role; label: string; club: string }) {
  const r = ROLE_LOOK[role] ?? ROLE_LOOK.player
  const I = r.icon
  const gold = role === 'owner'
  return (
    <section className={`card relative mt-3 overflow-hidden p-4 ${gold ? 'border-[#D9A93A]/60' : ''}`}>
      {gold && <span className="pointer-events-none absolute inset-x-0 top-0 h-20 opacity-20" style={{ background: 'linear-gradient(135deg,#FCE7A2,#D9A93A 45%,#9C6B12)', maskImage: 'linear-gradient(to bottom,#000,transparent)', WebkitMaskImage: 'linear-gradient(to bottom,#000,transparent)' }} aria-hidden />}
      <div className="relative flex items-center gap-3">
        <span className={`flex size-11 shrink-0 items-center justify-center rounded-full ${r.chip}`} style={r.style}><I size={21} aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[0.75rem] text-sub">You are signed in as</div>
          <div className="flex flex-wrap items-center gap-2"><span className="truncate text-[1.0625rem] font-semibold">{label}</span><RoleBadge role={role} /></div>
        </div>
      </div>
      <ul className="relative mt-3 grid gap-1.5 text-sm text-sub sm:grid-cols-3">
        {r.can.map(x => <li key={x} className="flex gap-2"><span className="mt-[7px] size-1.5 shrink-0 rounded-full" style={r.style ?? { background: 'currentColor' }} aria-hidden />{x}</li>)}
      </ul>
      <p className="relative mt-2 text-xs text-mute">{role === 'owner' ? `You own ${club}.` : role === 'admin' ? `Only the owner of ${club} can add or remove admins.` : `Ask an admin of ${club} for more access.`}</p>
    </section>
  )
}
