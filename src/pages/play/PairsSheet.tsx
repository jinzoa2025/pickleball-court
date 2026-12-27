import { useEffect, useMemo, useState } from 'react'
import { Link2, X } from 'lucide-react'
import { pairMap } from '@/domain/matchmaking'
import type { PlayerRow, QueueRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Avatar, Button, Field, IconButton, Select, Sheet } from '@/components/ui'

interface Props { open: boolean; onClose: () => void; sessionId: string; pairs: unknown; queue: QueueRow[]; byId: Map<string, PlayerRow> }

/** Pair up: two players who always play on the same team in this session. */
export function PairsSheet({ open, onClose, sessionId, pairs, queue, byId }: Props) {
  const { run, pendingName } = useOp()
  const pm = useMemo(() => pairMap(pairs), [pairs])
  const list = [...pm.entries()].filter(([x, y]) => x < y && byId.has(x) && byId.has(y)).map(([x, y]) => [byId.get(x)!, byId.get(y)!] as const)
  const here = queue.filter(q => q.state !== 'left' && byId.has(q.player_id)).map(q => byId.get(q.player_id)!)
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
  const free = here.filter(p => !pm.has(p.id))
  const [a, setA] = useState(''), [b, setB] = useState('')
  useEffect(() => { if (!open) { setA(''); setB('') } }, [open])
  const pa = byId.get(a), pb = byId.get(b)
  const add = async () => {
    if (!pa || !pb) return
    const ok = await run('setPair', { session_id: sessionId, player_a: pa.id, player_b: pb.id }, { success: `${pa.display_name} and ${pb.display_name} will always be on the same team.` })
    if (ok) { setA(''); setB('') }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Pair up" footer={<Button className="flex-1" onClick={onClose}>Done</Button>}>
      <p className="mb-3 text-sm text-sub">Two players who want to play together. They wait in line as one, and every draw puts them on the same team. They stay paired until you tap the cross, or one of them checks out.</p>
      {list.length > 0 && (
        <ul className="mb-4 divide-y divide-line rounded-[var(--radius-card)] border border-line">
          {list.map(([x, y]) => (
            <li key={x.id} className="flex items-center gap-2.5 px-3 py-2">
              <Avatar name={x.display_name} photo={x.photo_key} size={28} zoom={false} />
              <Link2 size={15} className="shrink-0 text-lime" aria-hidden />
              <Avatar name={y.display_name} photo={y.photo_key} size={28} zoom={false} />
              <span className="min-w-0 flex-1 break-words text-[0.9375rem] leading-tight">{x.display_name} and {y.display_name}</span>
              <IconButton label={`Unpair ${x.display_name} and ${y.display_name}`} className="size-10" disabled={pendingName === 'setPair'}
                onClick={() => run('setPair', { session_id: sessionId, player_a: x.id }, { success: `${x.display_name} and ${y.display_name} are no longer paired.` })}><X size={18} /></IconButton>
            </li>
          ))}
        </ul>
      )}
      {free.length >= 2 ? (
        <div className="space-y-3">
          <Field label="First player">
            <Select value={a} onChange={e => { setA(e.target.value); if (e.target.value === b) setB('') }}>
              <option value="">Pick a player</option>
              {free.map(p => <option key={p.id} value={p.id}>{p.display_name}</option>)}
            </Select>
          </Field>
          <Field label="Plays with">
            <Select value={b} onChange={e => setB(e.target.value)} disabled={!a}>
              <option value="">Pick a player</option>
              {free.filter(p => p.id !== a).map(p => <option key={p.id} value={p.id}>{p.display_name}</option>)}
            </Select>
          </Field>
          <Button className="w-full" disabled={!pa || !pb} busy={pendingName === 'setPair'} onClick={add}><Link2 size={17} />Pair them</Button>
        </div>
      ) : <p className="text-sm text-sub">{here.length < 2 ? 'Check in at least 2 players to pair them.' : 'Everyone checked in is already paired.'}</p>}
    </Sheet>
  )
}
