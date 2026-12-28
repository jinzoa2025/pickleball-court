import { startRank } from '@/domain/stars'
import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, CircleCheck, Clock, Coffee, Link2, LogOut, Pause, Play, Search, UserPlus } from 'lucide-react'
import { useFlip } from '@/lib/flip'
import { PickleBall } from '@/components/PickleBall'
import { pairMap, priorityOrder, type QueueCandidate } from '@/domain/matchmaking'
import type { PlayerRow, QueueRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { minutes } from '@/lib/format'
import { Avatar, Button, DivisionBadge, Empty, IconButton, Input, Sheet } from '@/components/ui'
import { AddPlayerSheet } from '@/pages/players/AddPlayerSheet'
import { useToast } from '@/components/Toast'
import { PairsSheet } from './PairsSheet'

interface Props { sessionId: string; pairs?: unknown; queue: QueueRow[]; byId: Map<string, PlayerRow>; players: PlayerRow[]; maxBypasses: number; canScore: boolean; now: number; frozen?: boolean; myId?: string | null }

export function QueuePanel({ sessionId, pairs, queue, byId, players, maxBypasses, canScore, now, frozen, myId }: Props) {
  const { run } = useOp()
  const [checkIn, setCheckIn] = useState(false)
  const [pairing, setPairing] = useState(false)
  const pm = useMemo(() => pairMap(pairs), [pairs])
  const waiting = useMemo(() => {
    const c: (QueueCandidate & { row: QueueRow })[] = queue.filter(q => q.state === 'waiting' && byId.has(q.player_id)).map(q => {
      const p = byId.get(q.player_id)!
      return { id: p.id, name: p.display_name, gender: p.gender, rating: p.current_rating, eligible_since: q.eligible_since, games_played: q.games_played, queue_order: q.queue_order, bypass_count: q.bypass_count, row: q }
    })
    // Pair up: a pair waits in line as one, at the place of whichever partner is further ahead
    const ordered = priorityOrder(c, maxBypasses), out: typeof ordered = [], seen = new Set<string>()
    for (const x of ordered) {
      if (seen.has(x.id)) continue
      out.push(x); seen.add(x.id)
      const mate = ordered.find(y => y.id === pm.get(x.id))
      if (mate && !seen.has(mate.id)) { out.push(mate); seen.add(mate.id) }
    }
    return out
  }, [queue, byId, maxBypasses, pm])
  const resting = queue.filter(q => q.state === 'resting')
  const onCourt = queue.filter(q => q.state === 'playing' || q.state === 'reserved').length
  const list = useFlip<HTMLOListElement>(waiting.map(c => c.id).join() + '|' + resting.map(r => r.player_id).join())

  return (
    <section aria-label="Queue">
      <div className="mb-2.5 flex min-h-9 items-center justify-between gap-3">
        <h2 className="display text-[1.25rem]">Queue <span className="tnum text-lime">{waiting.length}</span><span className="ml-2 text-sm font-medium normal-case tracking-normal text-sub">{onCourt} on court</span></h2>
        {canScore && <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setPairing(true)} aria-label="Pair up players"><Link2 size={16} />Pair up{pm.size > 0 && <span className="tnum text-lime">{pm.size / 2}</span>}</Button>
          <Button size="sm" variant="secondary" onClick={() => setCheckIn(true)}><UserPlus size={16} />Check in</Button>
        </div>}
      </div>
      {waiting.length === 0 && resting.length === 0 ? (
        <Empty title="Nobody waiting" body="Check players in as they arrive. They join the back of the queue.">
          {canScore && <Button onClick={() => setCheckIn(true)}><UserPlus size={18} />Check in players</Button>}
        </Empty>
      ) : (
        <ol ref={list} className="card relative divide-y divide-line overflow-hidden">
          {waiting.map((c, i) => {
            const p = byId.get(c.id)!
            const must = c.bypass_count >= maxBypasses
            return (
              <li key={c.id} data-flip={c.id} style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
                className={`queue-row relative flex items-center gap-2.5 bg-surf px-2.5 py-2 sm:gap-3 sm:px-3 lg:gap-2 lg:py-1.5 ${i < 4 ? 'on-deck' : ''} ${c.id === myId ? 'is-me' : ''}`}>
                <span className={`display tnum w-5 shrink-0 text-center text-[1.125rem] sm:w-6 sm:text-[1.25rem] ${i < 4 ? 'text-lime' : 'text-mute'}`}>{i + 1}</span>
                <span className="sm:hidden"><Avatar name={p.display_name} photo={p.photo_key} size={28} /></span><span className="hidden sm:inline-flex"><Avatar name={p.display_name} photo={p.photo_key} size={32} /></span>
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 break-words text-[0.9375rem] font-medium leading-tight lg:text-[0.875rem]">{p.display_name}{must && <span className="ml-1.5 rounded-[4px] bg-lime/15 px-1.5 py-0.5 align-middle text-[0.5625rem] font-bold uppercase text-lime">Next</span>}</div>
                  <div className="tnum mt-0.5 flex items-center gap-2.5 overflow-hidden whitespace-nowrap text-[0.75rem] text-sub">
                    <span className="flex items-center gap-1" aria-label={`${c.games_played} ${c.games_played === 1 ? 'game' : 'games'} played`}><PickleBall size={12} />{c.games_played}</span>
                    <span className={`flex items-center gap-1 ${frozen ? 'text-warn' : ''}`} aria-label={`${frozen ? 'paused at' : 'waiting'} ${minutes(Math.max(0, now - c.eligible_since))}`}>{frozen ? <Pause size={12} /> : <Clock size={12} />}{minutes(Math.max(0, now - c.eligible_since))}</span>
                    <DivisionBadge rank={p.star ?? startRank()} size="sm" />
                    {pm.has(c.id) && byId.has(pm.get(c.id)!) && <span className="flex min-w-0 items-center gap-1 truncate text-lime" aria-label={`Paired with ${byId.get(pm.get(c.id)!)!.display_name}`}><Link2 size={12} className="shrink-0" />{byId.get(pm.get(c.id)!)!.display_name.split(' ')[0]}</span>}
                  </div>
                </div>
                {canScore && <>
                  <IconButton label={`Rest ${p.display_name}`} className="size-10 lg:size-8" onClick={() => run('setResting', { session_id: sessionId, player_id: p.id, resting: true }, { success: `${p.display_name} is resting.` })}><Coffee size={18} /></IconButton>
                  <span className="hidden sm:contents"><IconButton label={`Check out ${p.display_name}`} className="size-10 lg:size-8" onClick={() => run('checkOut', { session_id: sessionId, player_id: p.id }, { success: `${p.display_name} checked out.` })}><LogOut size={18} /></IconButton></span>
                </>}
              </li>
            )
          })}
          {resting.map(q => {
            const p = byId.get(q.player_id); if (!p) return null
            return (
              <li key={q.player_id} data-flip={q.player_id} className="flex items-center gap-2.5 bg-surf px-2.5 py-2 opacity-70 sm:gap-3 sm:px-3">
                <Coffee size={18} className="mx-0.5 shrink-0 text-mute" aria-hidden />
                <span className="sm:hidden"><Avatar name={p.display_name} photo={p.photo_key} size={28} /></span><span className="hidden sm:inline-flex"><Avatar name={p.display_name} photo={p.photo_key} size={32} /></span>
                <div className="min-w-0 flex-1"><div className="break-words text-[0.9375rem] leading-tight">{p.display_name}</div><div className="text-xs text-sub">Resting</div></div>
                {canScore && <>
                  <Button size="sm" variant="secondary" onClick={() => run('setResting', { session_id: sessionId, player_id: p.id, resting: false }, { success: `${p.display_name} is back in the queue.` })}><Play size={15} />Back in</Button>
                  <IconButton label={`Check out ${p.display_name}`} onClick={() => run('checkOut', { session_id: sessionId, player_id: p.id })}><LogOut size={18} /></IconButton>
                </>}
              </li>
            )
          })}
        </ol>
      )}
      {canScore && <PairsSheet open={pairing} onClose={() => setPairing(false)} sessionId={sessionId} pairs={pairs} queue={queue} byId={byId} />}
      <CheckInSheet open={checkIn} onClose={() => setCheckIn(false)} sessionId={sessionId} queue={queue} players={players} />
    </section>
  )
}

function CheckInSheet({ open, onClose, sessionId, queue, players }: { open: boolean; onClose: () => void; sessionId: string; queue: QueueRow[]; players: PlayerRow[] }) {
  const { run } = useOp()
  const toast = useToast()
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [showHere, setShowHere] = useState(false)
  // players tapped in this sheet leave the list at once, before the server's new list arrives
  const [justIn, setJustIn] = useState<Set<string>>(() => new Set())
  useEffect(() => { if (!open) { setJustIn(new Set()); setShowHere(false); setQ('') } }, [open])
  const here = new Map(queue.filter(x => x.state !== 'left').map(x => [x.player_id, x.state as string]))
  for (const id of justIn) if (!here.has(id)) here.set(id, 'waiting')
  const active = players.filter(p => !p.archived_at)
  const match = (p: PlayerRow) => p.display_name.toLowerCase().includes(q.trim().toLowerCase())
  const notYet = active.filter(p => !here.has(p.id) && match(p)).sort((a, b) => a.display_name.localeCompare(b.display_name))
  const inNow = active.filter(p => here.has(p.id) && match(p)).sort((a, b) => a.display_name.localeCompare(b.display_name))
  const hereCount = active.filter(p => here.has(p.id)).length
  const add = async (p: PlayerRow) => {
    setJustIn(s => new Set(s).add(p.id))
    try { await run('checkIn', { session_id: sessionId, player_id: p.id }, { success: `${p.display_name} is checked in.`, raw: true }) }
    catch (e) {
      setJustIn(s => { const n = new Set(s); n.delete(p.id); return n })
      toast.show(e instanceof Error ? e.message : `Could not check in ${p.display_name}.`, 'error')
    }
  }
  return (
    <>
      <Sheet open={open && !adding} onClose={onClose} title="Check in" footer={<>
        <Button variant="secondary" className="flex-1" onClick={() => setAdding(true)}><UserPlus size={17} />New player</Button>
        <Button className="flex-1" onClick={onClose}><Check size={17} />Done</Button>
      </>}>
        <div className="relative mb-3">
          <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search players" aria-label="Search players" className="pl-9" />
        </div>
        <p className="mb-2 text-sm text-sub" aria-live="polite">
          <span className="font-semibold text-lime">{hereCount} checked in</span> · {active.length - hereCount} not yet
        </p>
        <ul className="divide-y divide-line">
          {notYet.map(p => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <Avatar name={p.display_name} photo={p.photo_key} size={34} />
              <span className="min-w-0 flex-1 break-words text-[1rem] leading-tight">{p.display_name}</span>
              <Button size="sm" onClick={() => add(p)}>Check in</Button>
            </li>
          ))}
          {!notYet.length && !q.trim() && hereCount > 0 && <li className="py-6 text-center text-sm text-sub">Everyone is checked in.</li>}
          {!notYet.length && !inNow.length && q.trim() && <li className="py-6 text-center text-sm text-sub">No player matches “{q}”. Add them as a new player.</li>}
        </ul>
        {inNow.length > 0 && (
          <div className="mt-3 border-t border-line pt-3">
            <button type="button" onClick={() => setShowHere(v => !v)} aria-expanded={showHere || !!q.trim()}
              className="flex min-h-11 w-full items-center justify-between rounded-[var(--radius-card)] px-1 text-left text-[0.9375rem] font-semibold text-ink">
              <span className="flex items-center gap-2"><CircleCheck size={18} className="text-lime" aria-hidden />Already checked in ({inNow.length})</span>
              <ChevronDown size={18} className={`text-sub transition ${showHere || q.trim() ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {(showHere || !!q.trim()) && (
              <ul className="divide-y divide-line">
                {inNow.map(p => {
                  const st = here.get(p.id)
                  return (
                    <li key={p.id} className="flex items-center gap-3 py-2 opacity-80">
                      <Avatar name={p.display_name} photo={p.photo_key} size={30} />
                      <span className="min-w-0 flex-1 break-words leading-tight">{p.display_name}</span>
                      <span className="flex items-center gap-1 text-sm font-medium text-lime"><Check size={15} aria-hidden />{st === 'reserved' ? 'Called' : st === 'playing' ? 'Playing' : st === 'resting' ? 'Resting' : 'In the queue'}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
      </Sheet>
      <AddPlayerSheet open={open && adding} onClose={() => setAdding(false)} onAdded={async id => { setAdding(false); setJustIn(s => new Set(s).add(id)); await run('checkIn', { session_id: sessionId, player_id: id }, { success: 'Added and checked in.' }) }} />
    </>
  )
}
