import { useEffect, useState } from 'react'
import { bandLabel, bandRange, cleanRule, fitsBand, ruleLabel, type CourtRule } from '@/domain/courtRules'
import { FORMAT_LABEL, LEVELS, LEVEL_NAMES, type MatchFormat, type PlayLevel, type Settings } from '@/domain/types'
import type { PlayerRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Button, Field, Select, Sheet } from '@/components/ui'

const FORMATS: MatchFormat[] = ['open', 'mixed', 'mens', 'womens', 'gender_separated']

/** One tap rules for the common cases; Custom below for anything else. */
const PRESETS: { label: string; rule: CourtRule }[] = [
  { label: 'Beginners', rule: { format: null, min: null, max: 'beginner' } },
  { label: "Women's", rule: { format: 'womens', min: null, max: null } },
  { label: "Men's", rule: { format: 'mens', min: null, max: null } },
  { label: 'Mixed', rule: { format: 'mixed', min: null, max: null } },
  { label: 'Advanced', rule: { format: null, min: 'advanced', max: null } },
]
const same = (a: CourtRule | null, b: CourtRule | null) => (a?.format ?? null) === (b?.format ?? null) && (a?.min ?? null) === (b?.min ?? null) && (a?.max ?? null) === (b?.max ?? null)

/** Pin a court to one kind of game for this session. Draws for this court then only pull players who fit. */
export function CourtRuleSheet({ open, onClose, courtId, courtName, current, waitingPlayers, settings }: {
  open: boolean; onClose: () => void; courtId: string; courtName: string; current: CourtRule | null
  waitingPlayers: PlayerRow[]; settings: Partial<Settings>
}) {
  const { run, pendingName } = useOp()
  const [format, setFormat] = useState<MatchFormat | ''>(current?.format ?? '')
  const [min, setMin] = useState<PlayLevel | ''>(current?.min ?? '')
  const [max, setMax] = useState<PlayLevel | ''>(current?.max ?? '')
  useEffect(() => { if (open) { setFormat(current?.format ?? ''); setMin(current?.min ?? ''); setMax(current?.max ?? '') } }, [open, current?.format, current?.min, current?.max])
  const rule = cleanRule({ format: format || null, min: min || null, max: max || null })
  const fit = waitingPlayers.filter(p => fitsBand(rule, settings, p.current_rating) && (!rule?.format || rule.format === 'open' || (rule.format === 'mens' ? p.gender === 'male' : rule.format === 'womens' ? p.gender === 'female' : p.gender !== 'unspecified'))).length
  const range = rule && (rule.min || rule.max) ? bandRange(rule, settings) : null
  const save = async (r: CourtRule | null) => {
    const ok = await run('setCourtRule', { session_court_id: courtId, format: r?.format ?? null, min: r?.min ?? null, max: r?.max ?? null },
      { success: r ? `${courtName}: ${ruleLabel(r)}. Draws for it now fit this rule.` : `${courtName} takes any game again.` })
    if (ok) onClose()
  }
  const pickPreset = (r: CourtRule) => { setFormat(r.format ?? ''); setMin(r.min ?? ''); setMax(r.max ?? '') }
  return (
    <Sheet open={open} onClose={onClose} title={`${courtName} rule`}
      footer={<>
        {current && <Button variant="ghost" className="flex-1" busy={pendingName === 'setCourtRule' && !rule} onClick={() => save(null)}>Any game</Button>}
        <Button className="flex-1" disabled={same(rule, current) || !rule} busy={pendingName === 'setCourtRule' && !!rule} onClick={() => save(rule)}>Save rule</Button>
      </>}>
      <div className="space-y-4 text-sm">
        <p className="text-sub">Pin {courtName} to one kind of game for this session. Draws for {courtName} only pick players who fit, and other teams can't start here.</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick rules">
          {PRESETS.map(p => (
            <button key={p.label} type="button" aria-pressed={same(rule, p.rule)} onClick={() => pickPreset(p.rule)}
              className={`min-h-10 rounded-full border px-3.5 text-[0.8125rem] font-semibold ${same(rule, p.rule) ? 'border-lime bg-lime/15 text-lime' : 'border-line text-sub'}`}>{p.label}</button>
          ))}
        </div>
        <Field label="Format">
          <Select value={format} onChange={e => setFormat(e.target.value as MatchFormat | '')}>
            <option value="">Any format (use the Next up choice)</option>
            {FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Lowest level">
            <Select value={min} onChange={e => setMin(e.target.value as PlayLevel | '')}>
              <option value="">Any</option>
              {LEVELS.map(l => <option key={l} value={l}>{LEVEL_NAMES[l]}</option>)}
            </Select>
          </Field>
          <Field label="Highest level">
            <Select value={max} onChange={e => setMax(e.target.value as PlayLevel | '')}>
              <option value="">Any</option>
              {LEVELS.map(l => <option key={l} value={l}>{LEVEL_NAMES[l]}</option>)}
            </Select>
          </Field>
        </div>
        <div className="card px-3 py-2.5">
          <div className="font-semibold">{rule ? ruleLabel(rule) : 'Any game'}</div>
          <p className="mt-0.5 text-xs text-sub">
            {range ? `${bandLabel(rule)} means a hidden skill rating ${range.from != null ? `from ${range.from}` : ''}${range.from != null && range.below != null ? ' and ' : ''}${range.below != null ? `below ${range.below}` : ''}. Players move up by themselves as they win. ` : ''}
            {fit} of {waitingPlayers.length} waiting {fit === 1 ? 'fits' : 'fit'} right now.
          </p>
        </div>
      </div>
    </Sheet>
  )
}
