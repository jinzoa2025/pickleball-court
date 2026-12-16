import { useMemo, useState } from 'react'
import { parseRosterList, listNameKey } from '@/domain/rosterList'
import type { PlayerRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Button, Field, Segmented, Sheet } from '@/components/ui'

type Level = 'beginner' | 'intermediate' | 'advanced'
const SAMPLE = 'Men\n1. Juan Cruz\n2. Pedro Santos\n\nWomen\n1. Maria Reyes\n2. Ana Lopez'

export function PasteListSheet({ open, onClose, players }: { open: boolean; onClose: () => void; players: PlayerRow[] }) {
  const { run } = useOp()
  const [text, setText] = useState('')
  const [level, setLevel] = useState<Level>('intermediate')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ added: string[]; skipped: string[] } | null>(null)

  const have = useMemo(() => new Set(players.filter(p => !p.archived_at).map(p => listNameKey(p.display_name))), [players])
  const parsed = useMemo(() => parseRosterList(text), [text])
  const fresh = parsed.players.filter(p => !have.has(listNameKey(p.display_name)))
  const already = parsed.players.filter(p => have.has(listNameKey(p.display_name)))
  const men = fresh.filter(p => p.gender === 'male').length
  const women = fresh.filter(p => p.gender === 'female').length
  const notSet = fresh.length - men - women

  const close = () => { setText(''); setDone(null); setLevel('intermediate'); onClose() }
  const save = async () => {
    setBusy(true)
    try {
      const r = await run<{ added: string[]; skipped: string[] }>('addPlayers', { players: fresh, level })
      if (r) { setDone(r); setText('') }
    } finally { setBusy(false) }
  }

  if (done) return (
    <Sheet open={open} onClose={close} title="Players added" footer={<Button className="flex-1" onClick={close}>Done</Button>}>
      <p className="text-lg font-semibold">{done.added.length === 1 ? '1 player added.' : `${done.added.length} players added.`}</p>
      {done.skipped.length > 0 && <p className="mt-2 text-base text-sub">Already in the club, so not added again: {done.skipped.join(', ')}.</p>}
      <p className="mt-2 text-base text-sub">You can change a player's gender or rating on their page.</p>
    </Sheet>
  )

  return (
    <Sheet open={open} onClose={close} title="Paste a list"
      footer={<Button className="flex-1" size="lg" busy={busy} disabled={fresh.length === 0} onClick={save}>
        {fresh.length === 0 ? 'Add players' : fresh.length === 1 ? 'Add 1 player' : `Add ${fresh.length} players`}
      </Button>}>
      <div className="space-y-4">
        <Field label="Names, one on each line" hint='Put "Men" or "Women" above each group. Numbers in front are fine.'>
          <textarea value={text} onChange={e => setText(e.target.value)} rows={8} placeholder={SAMPLE} aria-label="List of names"
            className="w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2.5 text-base text-ink placeholder:text-mute focus:border-lime/60 focus:outline-none" />
        </Field>
        <Field label="Starting level for everyone" hint="You can change each player's rating later.">
          <Segmented label="Starting level" value={level} onChange={setLevel} options={[{ value: 'beginner', label: 'Beginner' }, { value: 'intermediate', label: 'Intermediate' }, { value: 'advanced', label: 'Advanced' }]} />
        </Field>
        {parsed.players.length > 0 && (
          <section aria-label="Check the list" className="rounded-[var(--radius-card)] border border-line p-3">
            <p className="text-base font-semibold">
              {fresh.length === 0 ? 'Everyone here is already in the club.' : `New: ${[men && (men === 1 ? '1 man' : `${men} men`), women && (women === 1 ? '1 woman' : `${women} women`), notSet && `${notSet} with no gender`].filter(Boolean).join(', ')}`}
            </p>
            {fresh.length > 0 && <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-base">
              {fresh.map(p => <li key={p.display_name} className="flex justify-between gap-3"><span>{p.display_name}</span><span className="text-sm text-mute">{p.gender === 'male' ? 'Man' : p.gender === 'female' ? 'Woman' : 'Not set'}</span></li>)}
            </ul>}
            {already.length > 0 && <p className="mt-2 text-sm text-sub">Already in the club, will skip: {already.map(p => p.display_name).join(', ')}</p>}
            {parsed.repeated.length > 0 && <p className="mt-1 text-sm text-sub">Listed twice, added once: {parsed.repeated.join(', ')}</p>}
            {parsed.tooLong.length > 0 && <p className="mt-1 text-sm text-err">Too long, will skip (40 letters max): {parsed.tooLong.join(', ')}</p>}
            {notSet > 0 && <p className="mt-1 text-sm text-sub">Names above the first "Men" or "Women" line get no gender.</p>}
          </section>
        )}
      </div>
    </Sheet>
  )
}
