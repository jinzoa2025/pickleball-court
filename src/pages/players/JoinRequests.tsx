import { ArrowRight, Check, Link2, MapPin, UserPlus, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ClubState } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Avatar, Button } from '@/components/ui'
import { genderText } from '@/pages/account/MePage'

const LEVEL = { beginner: 'Beginner', novice: 'Novice', intermediate: 'Intermediate', advanced: 'Advanced' } as const

/** Players who asked to join with their own account. Saying yes adds them to the roster. */
export function JoinRequests({ s }: { s: ClubState }) {
  const { run, pending } = useOp()
  if (!s.join_requests.length) return null
  return (
    <section aria-label="Join requests" className="card rise-in mt-4 border-lime/40 p-3">
      <h2 className="display px-1 text-[1.25rem]">Want to join <span className="tnum text-lime">{s.join_requests.length}</span></h2>
      <ul className="mt-2 divide-y divide-line">
        {s.join_requests.map(r => (
          <li key={r.id} className="flex items-center gap-3 py-2.5">
            <Avatar name={r.display_name} photo={r.photo_key} size={42} />
            <div className="min-w-0 flex-1">
              <div className="break-words font-medium">{r.display_name} <span className="text-xs text-mute">@{r.username}</span></div>
              <div className="flex flex-wrap gap-x-2 text-xs text-sub">
                <span>{LEVEL[r.level]}</span><span>{genderText(r.gender)}</span>
                {r.area && <span className="flex items-center gap-0.5"><MapPin size={11} aria-hidden />{r.area}</span>}
              </div>
              {r.claim_name && <p className="mt-1 flex items-center gap-1 text-sm font-semibold text-lime"><Link2 size={14} aria-hidden />Says they are {r.claim_name}{r.claim_rating != null && <span className="font-normal text-sub"> · rating {r.claim_rating}</span>}</p>}
              {r.message && <p className="mt-0.5 line-clamp-2 text-xs text-mute">“{r.message}”</p>}
            </div>
            <Button size="sm" busy={pending} onClick={() => run('decideJoin', { id: r.id, approve: true }, { success: r.claim_name ? `${r.display_name} is now ${r.claim_name}.` : `${r.display_name} joined the club.` })}><Check size={15} />Yes</Button>
            <Button size="sm" variant="ghost" aria-label={`Say no to ${r.display_name}`} onClick={() => run('decideJoin', { id: r.id, approve: false }, { success: 'Request declined.' })}><X size={15} /></Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A plain note at the top of Play when players are waiting for a yes, with one button to see them. */
export function JoinRequestsNote({ s }: { s: ClubState }) {
  const n = s.join_requests.length
  if (!n) return null
  const names = s.join_requests.slice(0, 3).map(r => r.display_name).join(', ') + (n > 3 ? ` and ${n - 3} more` : '')
  return (
    <Link to="/admin" className="card rise-in mb-4 flex items-center gap-3 border-lime/50 p-4 hover:bg-elev">
      <UserPlus size={24} className="shrink-0 text-lime" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold">{n === 1 ? '1 player wants to join' : `${n} players want to join`}</p>
        <p className="truncate text-base text-sub">{names}</p>
      </div>
      <span className="flex shrink-0 items-center gap-1 font-semibold text-lime">Check<ArrowRight size={18} aria-hidden /></span>
    </Link>
  )
}
