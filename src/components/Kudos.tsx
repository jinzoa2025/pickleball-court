import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, HandHeart } from 'lucide-react'
import { KUDOS, kudoChips, type KudoKind } from '@/domain/kudos'
import { useAuth } from '@/lib/session'
import { useToast } from '@/components/Toast'
import { Button, Sheet } from '@/components/ui'

export interface KudosView { player_id: string; counts: Record<string, number>; total: number; mine_today: string[]; can_give: boolean }

/** Skill kudos wear the club's lime, character kudos wear gold, so the two kinds read apart at a glance. */
const TONE: Record<KudoKind, { dot: string; count: string; ring: string; on: string }> = {
  skill: { dot: 'bg-lime', count: 'bg-lime/20 text-lime', ring: 'border-lime/40', on: 'border-lime bg-lime/15' },
  character: { dot: 'bg-gold', count: 'bg-gold/20 text-gold', ring: 'border-gold/45', on: 'border-gold bg-gold/15' },
}
const KIND_LABEL: Record<KudoKind, string> = { skill: 'Skill', character: 'Character' }

function useKudos(playerId: string) {
  const { auth, call } = useAuth()
  return useQuery({
    queryKey: ['kudos', auth?.club.id, playerId],
    queryFn: () => call<KudosView>('GET', `/api/kudos?player=${encodeURIComponent(playerId)}`),
    enabled: !!auth && !!playerId,
    staleTime: 60_000,
  })
}

function Legend() {
  return (
    <div className="flex items-center gap-3 text-xs text-sub">
      {(['skill', 'character'] as const).map(k => <span key={k} className="flex items-center gap-1.5"><span className={`size-2 rounded-full ${TONE[k].dot}`} aria-hidden />{KIND_LABEL[k]}</span>)}
    </div>
  )
}

/** The Kudos card on a player's page: each kudo they got, with how many times. */
export function KudosCard({ playerId, name }: { playerId: string; name: string }) {
  const q = useKudos(playerId)
  const [give, setGive] = useState(false)
  const chips = q.data ? kudoChips(q.data.counts) : []
  const first = name.split(' ')[0]
  return (
    <section className="card mt-3 p-3 lg:p-4" aria-label="Kudos">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="display text-[1.25rem]">Kudos {q.data && q.data.total > 0 && <span className="tnum text-base text-sub">{q.data.total}</span>}</h2>
        <Legend />
      </div>
      {q.isLoading ? <p className="py-3 text-sm text-mute">Loading kudos…</p>
        : q.isError ? <p className="py-3 text-sm text-mute">Kudos could not load right now. Open this page again in a moment.</p>
        : chips.length ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {chips.map(k => (
              <li key={k.key} className={`flex min-h-10 items-center gap-2 rounded-full border bg-surf py-1 pl-1 pr-3.5 ${TONE[k.kind].ring}`}>
                <span className={`tnum flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-sm font-bold ${TONE[k.kind].count}`}>{k.n}</span>
                <span className="text-[0.9375rem] font-medium">{k.label}</span>
              </li>
            ))}
          </ul>
        ) : <p className="py-3 text-sm text-sub">No kudos yet.{q.data?.can_give ? ` Be the first to tell ${first} what they do well.` : ' Players give them to each other after games.'}</p>}
      {q.data?.can_give && (
        <Button variant="secondary" className="mt-3 w-full sm:w-auto" onClick={() => setGive(true)}><HandHeart size={18} />Give {first} kudos</Button>
      )}
      {give && <KudosSheet playerId={playerId} name={name} onClose={() => setGive(false)} />}
    </section>
  )
}

export function KudosSheet({ playerId, name, matchId, onClose }: { playerId: string; name: string; matchId?: string; onClose: () => void }) {
  return (
    <Sheet open onClose={onClose} title={`Kudos for ${name.split(' ')[0]}`} footer={<Button className="flex-1" onClick={onClose}>Done</Button>}>
      <KudosPicker playerId={playerId} name={name} matchId={matchId} />
    </Sheet>
  )
}

/** Big tap buttons, one per kudo. Tap once to give, tap again to take it back. Each kudo once a day per player. */
export function KudosPicker({ playerId, name, matchId }: { playerId: string; name: string; matchId?: string }) {
  const { auth, call } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const q = useKudos(playerId)
  const [busy, setBusy] = useState<string | null>(null)
  const mine = new Set(q.data?.mine_today ?? [])
  const tap = async (tag: string) => {
    if (busy) return
    setBusy(tag)
    try {
      const v = await call<KudosView>('POST', '/api/kudos', { player_id: playerId, tag, on: !mine.has(tag), ...(matchId ? { match_id: matchId } : {}) })
      qc.setQueryData(['kudos', auth?.club.id, playerId], v)
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not save. Try again.', 'error')
    } finally { setBusy(null) }
  }
  if (q.isLoading) return <p className="py-4 text-sm text-mute">Loading…</p>
  if (q.data && !q.data.can_give) return <p className="py-4 text-sm text-sub">This is you. Your kudos come from other players.</p>
  return (
    <div>
      <p className="text-sm text-sub">Tap what {name.split(' ')[0]} does well. Tap again to take it back. You can give each one once a day.</p>
      {(['skill', 'character'] as const).map(kind => (
        <div key={kind} className="mt-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-[0.8125rem] font-semibold uppercase tracking-wider text-sub"><span className={`size-2 rounded-full ${TONE[kind].dot}`} aria-hidden />{KIND_LABEL[kind]}</h3>
          <div className="grid grid-cols-2 gap-2">
            {KUDOS.filter(k => k.kind === kind).map(k => {
              const on = mine.has(k.key)
              return (
                <button key={k.key} type="button" aria-pressed={on} disabled={!!busy} onClick={() => tap(k.key)}
                  className={`flex min-h-12 items-center justify-between gap-2 rounded-[var(--radius-btn)] border px-3 text-left text-[0.9375rem] font-medium transition disabled:opacity-60 ${on ? TONE[kind].on : 'border-line bg-elev hover:border-ink/30'}`}>
                  <span>{k.label}</span>
                  {on ? <Check size={18} className={kind === 'skill' ? 'text-lime' : 'text-gold'} aria-label="Given" /> : <span className="tnum text-xs text-mute">{q.data?.counts[k.key] || ''}</span>}
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
