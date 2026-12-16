import { useMemo, useState } from 'react'
import { Coffee, LogOut, Play, Search, UserPlus } from 'lucide-react'
import { priorityOrder, type QueueCandidate } from '@/domain/matchmaking'
import type { PlayerRow, QueueRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { minutes } from '@/lib/format'
import { Avatar, Button, DivisionBadge, Empty, IconButton, Input, Sheet } from '@/components/ui'
import { AddPlayerSheet } from '@/pages/players/AddPlayerSheet'

interface Props { sessionId: string; queue: QueueRow[]; byId: Map<string, PlayerRow>; players: PlayerRow[]; maxBypasses: number; canScore: boolean; now: number }

export function QueuePanel({ sessionId, queue, byId, players, maxBypasses, canScore, now }: Props) {
  const { run } = useOp()
  const [checkIn, setCheckIn] = useState(false)
  const waiting = useMemo(() => {
    const c: (QueueCandidate & { row: QueueRow })[] = queue.filter(q => q.state === 'waiting' && byId.has(q.player_id)).map(q => {
      const p = byId.get(q.player_id)!
      return { id: p.id, name: p.display_name, gender: p.gender, rating: p.current_rating, eligible_since: q.eligible_since, games_played: q.games_played, queue_order: q.queue_order, bypass_count: q.bypass_count, row: q }
    })
    return priorityOrder(c, maxBypasses)
  }, [queue, byId, maxBypasses])
  const resting = queue.filter(q => q.state === 'resting')
  const onCourt = queue.filter(q => q.state === 'playing' || q.state === 'reserved').length

  return (
    <section aria-label="Queue">
      <div className="mb-2.5 flex min-h-9 items-center justify-between gap-3">
        <h2 className="display text-[1.25rem]">Queue <span className="tnum text-lime">{waiting.length}</span><span className="ml-2 text-sm font-medium normal-case tracking-normal text-sub">{onCourt} on court</span></h2>
        {canScore && <Button size="sm" variant="secondary" onClick={() => setCheckIn(true)}><UserPlus size={16} />Check in</Button>}
      </div>
      {waiting.length === 0 && resting.length === 0 ? (
        <Empty title="Nobody waiting" body="Check players in as they arrive. They join the back of the queue.">
          {canScore && <Button onClick={() => setCheckIn(true)}><UserPlus size={18} />Check in players</Button>}
        </Empty>
      ) : (
        <ol className="card divide-y divide-line">
          {waiting.map((c, i) => {
            const p = byId.get(c.id)!
            const must = c.bypass_count >= maxBypasses
            return (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                <span className={`display tnum w-6 text-center text-[1.25rem] ${i < 4 ? 'text-lime' : 'text-mute'}`}>{i + 1}</span>
                <Avatar name={p.display_name} photo={p.photo_key} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[0.9375rem] font-medium">{p.display_name}{must && <span className="ml-2 rounded-[4px] bg-lime/15 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase text-lime">Next</span>}</div>
                  <div className="tnum text-xs text-sub">{c.games_played} {c.games_played === 1 ? 'game' : 'games'} · waiting {minutes(now - c.eligible_since)}</div>
                </div>
                <DivisionBadge rating={p.current_rating} size="sm" />
                {canScore && <>
                  <IconButton label={`Rest ${p.display_name}`} onClick={() => run('setResting', { session_id: sessionId, player_id: p.id, resting: true }, { success: `${p.display_name} is resting.` })}><Coffee size={18} /></IconButton>
                  <IconButton label={`Check out ${p.display_name}`} className="hidden sm:inline-flex" onClick={() => run('checkOut', { session_id: sessionId, player_id: p.id }, { success: `${p.display_name} checked out.` })}><LogOut size={18} /></IconButton>
                </>}
              </li>
            )
          })}
          {resting.map(q => {
            const p = byId.get(q.player_id); if (!p) return null
            return (
              <li key={q.player_id} className="flex items-center gap-3 px-3 py-2 opacity-70">
                <Coffee size={18} className="mx-1 text-mute" aria-hidden />
                <Avatar name={p.display_name} photo={p.photo_key} size={32} />
                <div className="min-w-0 flex-1"><div className="truncate text-[0.9375rem]">{p.display_name}</div><div className="text-xs text-sub">Resting</div></div>
                {canScore && <>
                  <Button size="sm" variant="secondary" onClick={() => run('setResting', { session_id: sessionId, player_id: p.id, resting: false }, { success: `${p.display_name} is back in the queue.` })}><Play size={15} />Back in</Button>
                  <IconButton label={`Check out ${p.display_name}`} onClick={() => run('checkOut', { session_id: sessionId, player_id: p.id })}><LogOut size={18} /></IconButton>
                </>}
              </li>
            )
          })}
        </ol>
      )}
      <CheckInSheet open={checkIn} onClose={() => setCheckIn(false)} sessionId={sessionId} queue={queue} players={players} />
    </section>
  )
}

function CheckInSheet({ open, onClose, sessionId, queue, players }: { open: boolean; onClose: () => void; sessionId: string; queue: QueueRow[]; players: PlayerRow[] }) {
  const { run } = useOp()
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const here = new Map(queue.filter(x => x.state !== 'left').map(x => [x.player_id, x.state]))
  const list = players.filter(p => !p.archived_at && p.display_name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(here.has(a.id)) - Number(here.has(b.id)) || a.display_name.localeCompare(b.display_name))
  const add = async (p: PlayerRow) => {
    setBusy(p.id)
    await run('checkIn', { session_id: sessionId, player_id: p.id }, { success: `${p.display_name} is in the queue.` })
    setBusy(null)
  }
  return (
    <>
      <Sheet open={open && !adding} onClose={onClose} title="Check in" footer={<Button variant="secondary" className="flex-1" onClick={() => setAdding(true)}><UserPlus size={17} />New player</Button>}>
        <div className="relative mb-3">
          <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search players" aria-label="Search players" className="pl-9" />
        </div>
        <ul className="divide-y divide-line">
          {list.map(p => {
            const st = here.get(p.id)
            return (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <Avatar name={p.display_name} photo={p.photo_key} size={32} />
                <span className="min-w-0 flex-1 truncate">{p.display_name}</span>
                {st ? <span className="text-xs font-medium capitalize text-lime">{st === 'reserved' ? 'called' : st}</span>
                  : <Button size="sm" busy={busy === p.id} onClick={() => add(p)}>Check in</Button>}
              </li>
            )
          })}
          {!list.length && <li className="py-6 text-center text-sm text-sub">No player matches “{q}”. Add them as a new player.</li>}
        </ul>
      </Sheet>
      <AddPlayerSheet open={open && adding} onClose={() => setAdding(false)} onAdded={async id => { setAdding(false); await run('checkIn', { session_id: sessionId, player_id: id }, { success: 'Added and checked in.' }) }} />
    </>
  )
}
