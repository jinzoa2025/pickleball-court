import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { resolve, roundName, scoreBlock, scoreProblem, type TData, type TMatch } from '@/domain/tournament'
import { Button, Input, Sheet, Toggle } from '@/components/ui'
import { useOp } from '@/lib/session'

/** Enter or change one match's score, or mark it as being played now on a court. Big buttons, so it works at the courts. */
export function ScoreSheet({ tid, d, m, courts, onClose }: { tid: string; d: TData; m: TMatch; courts: string[]; onClose: () => void }) {
  const { run, pendingName } = useOp()
  const r = resolve(d)
  const x = r.get(m.id)!
  const name = (id?: string | null) => d.teams.find(t => t.id === id)?.name ?? 'Team'
  const [a, setA] = useState(m.score?.[0] ?? 0)
  const [b, setB] = useState(m.score?.[1] ?? 0)
  const [court, setCourt] = useState(m.court ?? '')
  const block = scoreBlock(d, m.id, r)
  const problem = scoreProblem(a, b)
  const hi = Math.max(a, b), lo = Math.min(a, b)
  const unusual = !problem && (hi < d.target || (hi > d.target && hi - lo !== 2) || hi - lo < 2)
  const title = `${x.num ? `Match ${x.num}` : 'Match'} score`
  const where = m.stage === 'group' ? `${d.groups.length > 1 ? `Group ${m.group}, ` : ''}${roundName(d, m).toLowerCase()}` : roundName(d, m)

  const save = async () => {
    if (await run('tournamentScore', { id: tid, match_id: m.id, score_a: a, score_b: b }, { success: 'Score saved.' })) onClose()
  }
  const clear = async () => {
    if (await run('tournamentScore', { id: tid, match_id: m.id, clear: true }, { success: 'Score cleared.' })) onClose()
  }
  const playing = (on: boolean) => run('tournamentPlaying', { id: tid, match_id: m.id, on, court: court.trim() || null }, { success: on ? 'Marked as playing now.' : 'No longer marked as playing.' })

  return (
    <Sheet open onClose={onClose} title={title}
      footer={<>
        <Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button className="flex-[2]" size="lg" disabled={!!block || !!problem} busy={pendingName === 'tournamentScore'} onClick={save}>Save score</Button>
      </>}>
      <p className="text-sm text-sub">{where} · games to {d.target}</p>
      {block ? <p className="mt-3 rounded-[var(--radius-btn)] border border-warn/40 bg-warn-bg p-3 text-sm text-warn">{block}</p> : null}
      <div className="mt-4 space-y-3">
        <Side label={name(x.a)} value={a} onChange={setA} />
        <div className="text-center text-sm font-semibold text-mute">against</div>
        <Side label={name(x.b)} value={b} onChange={setB} />
      </div>
      {problem && (a || b) ? <p className="mt-3 text-sm text-err">{problem}</p> : null}
      {unusual && <p className="mt-3 text-sm text-sub">Games usually go to {d.target}, win by 2. Save anyway if this is the real score.</p>}

      {!m.score && x.status !== 'done' && (
        <div className="mt-5 border-t border-line pt-4">
          <Toggle checked={x.status === 'live'} onChange={on => void playing(on)} disabled={pendingName === 'tournamentPlaying'}
            label="Playing now" hint="Players see this match at the top, with the court." />
          <label className="mt-2 block">
            <span className="mb-1 block text-sm font-semibold">Court</span>
            <Input value={court} onChange={e => setCourt(e.target.value)} maxLength={24} placeholder="Court 1" list="t-courts" />
            <datalist id="t-courts">{courts.map(c => <option key={c} value={c} />)}</datalist>
          </label>
          {x.status === 'live' && court.trim() !== (m.court ?? '') && <Button variant="secondary" size="sm" className="mt-2" onClick={() => void playing(true)}>Save court</Button>}
        </div>
      )}
      {m.score && !block && (
        <div className="mt-5 border-t border-line pt-4">
          <Button variant="danger" size="sm" busy={pendingName === 'tournamentScore'} onClick={clear}>Clear score</Button>
          <p className="mt-1 text-sm text-mute">Use this if the match was entered by mistake. The match goes back to not played.</p>
        </div>
      )}
    </Sheet>
  )
}

function Side({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const set = (n: number) => onChange(Math.max(0, Math.min(99, n)))
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-bg p-3">
      <div className="mb-2 text-base font-semibold leading-snug">{label}</div>
      <div className="flex items-center gap-2">
        <button type="button" aria-label={`One point less for ${label}`} onClick={() => set(value - 1)} className="flex size-14 shrink-0 items-center justify-center rounded-[var(--radius-btn)] border border-line bg-elev text-ink active:scale-95"><Minus size={22} /></button>
        <input type="number" inputMode="numeric" min={0} max={99} value={value} aria-label={`Points for ${label}`}
          onChange={e => set(Number(e.target.value.replace(/\D/g, '') || 0))} onFocus={e => e.target.select()}
          className="display tnum h-14 min-w-0 flex-1 rounded-[var(--radius-btn)] border border-line bg-surf text-center text-[2rem] text-ink focus:border-lime/70 focus:outline-none" />
        <button type="button" aria-label={`One point more for ${label}`} onClick={() => set(value + 1)} className="flex size-14 shrink-0 items-center justify-center rounded-[var(--radius-btn)] border border-lime/50 bg-lime/15 text-lime active:scale-95"><Plus size={22} /></button>
      </div>
    </div>
  )
}
