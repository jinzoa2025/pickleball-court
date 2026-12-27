import { Logo } from '@/components/ui'
import { RoleBadge, RoleCard, SiteAdminBadge } from '@/components/RoleBadge'
import type { Role } from '@/domain/types'

/** Preview only: how each role looks in the top bar and on Club admin, side by side. */
export function RolesTest() {
  const roles: Role[] = ['owner', 'admin', 'scorer', 'player']
  return (
    <div className="mx-auto max-w-lg p-4">
      <h1 className="display text-[1.5rem]">How each role looks</h1>
      <p className="text-sm text-sub">Top bar on a phone</p>
      <div className="mt-2 space-y-2">
        {roles.map(r => (
          <div key={r} className="card flex h-14 items-center gap-2.5 px-4">
            <Logo size={28} />
            <span className="flex min-w-0 flex-1 flex-col leading-tight"><span className="truncate text-[0.9375rem] font-semibold">Claver THPAL</span><span className="mt-0.5 flex"><RoleBadge role={r} size="xs" /></span></span>
          </div>
        ))}
        <div className="flex items-center gap-2 pt-1 text-sm text-sub"><SiteAdminBadge /> for you only, across every club</div>
      </div>
      <p className="mt-5 text-sm text-sub">Top of Club admin</p>
      {(['owner', 'admin'] as Role[]).map(r => <RoleCard key={r} role={r} label={r === 'owner' ? 'Christian' : 'Mica'} club="Claver THPAL" />)}
    </div>
  )
}
