import { startRank } from '@/domain/stars'
import { useEffect, useState } from 'react'
import { ArrowRight, ChevronDown, Clock, Dices, Hand, HelpCircle, Shuffle, Sparkles, Trophy, UserRoundCog } from 'lucide-react'
import { DrawHelp } from '@/components/DrawHelp'
import { BouncingBall } from '@/components/PickleBall'
import { FORMAT_LABEL, MODE_LABEL, PHError, type MatchFormat } from '@/domain/types'
import { useToast } from '@/components/Toast'
import type { PlayerRow, ProposalRow, SessionCourtRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { minutes } from '@/lib/format'
import { Avatar, Button, DivisionBadge, Select, Sheet } from '@/components/ui'

const FORMATS: MatchFormat[] = ['open', 'mixed', 'mens', 'womens', 'gender_separated']

interface Props {
  sessionId: string; proposal: ProposalRow | null; byId: Map<string, PlayerRow>
  /** free courts these teams may start on (court rules already checked) */
  freeCourts: SessionCourtRow[]; anyFree?: boolean; hasRules?: boolean
  waiting: number; waitingPlayers: PlayerRow[]; defaultFormat: MatchFormat; canScore: boolean; onManual: (a?: string[], b?: string[]) => void
}

const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Names flick through the team boxes while the draw runs, so a tap always shows something happening. */
function Shuffling({ names }: { names: string[] }) {
  const [i, setI] = useState(0)
  useEffect(() => { const t = setInterval(() => setI(x => x + 1), 90); return () => clearInterval(t) }, [])
  const pick = (k: number) => names.length ? names[(i * 3 + k * 7) % names.length] : '…'
  return (
    <section className="card relative overflow-hidden border-lime/40 p-3 shadow-[var(--shadow-glow)] sm:p-4" aria-label="Drawing teams" aria-busy>
      <div className="flex items-center gap-2"><Shuffle size={16} className="spin-slow text-lime" /><span className="eyebrow">Drawing fair teams…</span></div>
      <div className="mt-2.5 grid grid-cols-[1fr_auto_1fr] gap-2">
        {(['A', 'B'] as const).map((t, n) => (
          <div key={t} className={`rounded-[var(--radius-btn)] border p-2.5 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'}`} style={{ order: n * 2 }}>
            <div className={`text-[0.625rem] font-bold uppercase tracking-[.14em] ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</div>
            {[0, 1].map(k => <div key={k} className="shuffle-name truncate py-1 text-[0.875rem] font-medium">{pick(n * 2 + k)}</div>)}
          </div>
        ))}
        <div className="display flex items-center text-[1.125rem] text-mute" style={{ order: 1 }}>VS</div>
      </div>
    </section>
  )
}

export function NextUp({ sessionId, proposal, byId, freeCourts, anyFree = freeCourts.length > 0, hasRules = false, waiting, waitingPlayers, defaultFormat, canScore, onManual }: Props) {
  const { run } = useOp()
  const [format, setFormat] = useState<MatchFormat>(defaultFormat)
  const [why, setWhy] = useState(false)
  /** the extra choices (new partners, other names, by hand, chances) stay folded away until asked for */
  const [more, setMore] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [sending, setSending] = useState<string | null>(null)
  /** Winners vs winners: the group up next is waiting for a game on court to finish */
  const [waitNote, setWaitNote] = useState<string | null>(null)
  const toast = useToast()
  const draw = async (how: 'new' | 'partners' | 'names' = 'new', mix = false) => {
    if (drawing) return
    setDrawing(true)
    const court = how !== 'new' ? proposal?.explanation.court_id : undefined
    const go = run('generateProposal', { session_id: sessionId, format, reshuffle: how === 'partners', redraw: how === 'names', ...(court ? { session_court_id: court } : {}), ...(mix ? { mix: true } : {}) }, { raw: true })
      .then(() => setWaitNote(null), (e: unknown) => {
        if (e instanceof PHError && e.code === 'PH_WAITING') setWaitNote(e.message)
        else toast.show(e instanceof Error ? e.message : 'Something went wrong.', 'error')
      })
    await Promise.all([go, pause(700)])
    setDrawing(false)
  }
  useEffect(() => { if (proposal) setWaitNote(null) }, [proposal])
  const assign = async (scId: string) => {
    if (sending) return
    setSending(scId)
    const ok = await run('assignMatch', { proposal_id: proposal!.id, session_court_id: scId }, { success: 'Match is on court. Call the players.' })
    setSending(null)
    if (ok) window.dispatchEvent(new CustomEvent('ph:court-started', { detail: scId }))
  }

  if (drawing) return <Shuffling names={waitingPlayers.map(p => p.display_name)} />

  if (!proposal) {
    const ready = waiting >= 4
    return (
      <section className="card flex flex-wrap items-center gap-2 p-2.5 sm:flex-nowrap sm:gap-3 sm:p-3" aria-label="Next match">
        <BouncingBall />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[0.9375rem] font-semibold"><span className="tnum">{waiting}</span> waiting</div>
          <div className="truncate text-xs text-sub">{!ready ? `Need ${4 - waiting} more` : hasRules ? 'Draws fill the next free court by its rule' : 'Ready to draw'}</div>
        </div>
        <DrawHelp label="" className="size-10 shrink-0 px-0" />
        {canScore && <div className="flex w-full items-center gap-2 sm:w-auto sm:gap-3">
          <label className="hidden sm:block"><span className="sr-only">Format</span>
            <Select value={format} onChange={e => setFormat(e.target.value as MatchFormat)} className="h-10 py-0 text-sm">{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</Select>
          </label>
          <span className="contents sm:hidden"><Button variant="secondary" disabled={!ready} className="whitespace-nowrap" onClick={() => onManual()}><Hand size={17} />By hand</Button></span>
          <span className="hidden sm:block"><Button size="sm" variant="ghost" disabled={!ready} onClick={() => onManual()}>By hand</Button></span>
          <span className="contents sm:hidden"><Button disabled={!ready} className={`flex-1 whitespace-nowrap ${ready ? 'btn-shine' : ''}`} onClick={() => draw()}><Sparkles size={17} />Draw teams</Button></span>
          <span className="hidden sm:block"><Button size="sm" disabled={!ready} className={`whitespace-nowrap ${ready ? 'btn-shine' : ''}`} onClick={() => draw()}><Sparkles size={16} />Draw teams</Button></span>
        </div>}
        {canScore && waitNote && ready && (
          <div className="flex w-full flex-wrap items-center gap-2 rounded-[var(--radius-btn)] border border-warn/40 bg-warn/10 p-2.5" role="status">
            <Trophy size={17} className="shrink-0 text-warn" aria-hidden />
            <p className="min-w-0 flex-1 text-sm leading-snug">{waitNote.replace(/^Winners vs winners: /, '')}</p>
            <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={() => draw('new', true)}><Shuffle size={15} />Mix this once</Button>
          </div>
        )}
      </section>
    )
  }

  const ex = proposal.explanation
  const team = (ids: string[]) => ids.map(id => byId.get(id)).filter(Boolean) as PlayerRow[]
  const winA = Math.round((ex.chosen?.win_prob_a ?? 0.5) * 100)
  return (
    <section key={proposal.id} className={`card relative overflow-hidden border-lime/40 p-3 shadow-[var(--shadow-glow)] sm:p-4 ${sending ? 'send-off' : 'deal-in'}`} aria-label="Next match">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="eyebrow">Next up{ex.court_name ? ` · for ${ex.court_name}` : ''} · {FORMAT_LABEL[proposal.format]}</div>
          <h2 className="display mt-1 text-[1.375rem] sm:text-[1.625rem]">{proposal.override_reason ? 'Teams picked by hand' : 'Fair teams drawn'}</h2>
        </div>
      </div>
      <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-1.5 sm:mt-3 sm:gap-2">
        {(['A', 'B'] as const).map((t, i) => (
          <div key={t} className={`min-w-0 rounded-[var(--radius-btn)] border px-2 py-1.5 sm:p-2.5 ${t === 'A' ? 'border-team-a-line bg-team-a/70' : 'border-team-b-line bg-team-b/70'}`} style={{ order: i * 2 }}>
            <div className={`text-[0.625rem] font-bold uppercase tracking-[.14em] ${t === 'A' ? 'text-team-a-ink' : 'text-team-b-ink'}`}>Team {t}</div>
            {team(t === 'A' ? proposal.team_a : proposal.team_b).map(p => (
              <div key={p.id} className="flex items-center gap-1.5 py-0.5 sm:gap-2 sm:py-1">
                <Avatar name={p.display_name} photo={p.photo_key} team={t} size={22} />
                <span title={p.display_name} className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium leading-tight sm:text-[0.875rem]">{p.display_name}</span>
                <DivisionBadge rank={p.star ?? startRank()} size="sm" />
              </div>
            ))}
          </div>
        ))}
        <div className="display flex items-center text-[0.875rem] text-mute sm:text-[1.125rem]" style={{ order: 1 }}>VS</div>
      </div>
      {canScore && (
        <div className="mt-3 space-y-2">
          {!freeCourts.length && anyFree && <p className="flex items-center gap-1.5 text-sm leading-snug text-sub"><Clock size={15} className="shrink-0" aria-hidden />These teams don't fit the rules of the free courts. Draw again, or wait for {ex.court_name ?? 'a court that fits'}.</p>}
          {!freeCourts.length && !anyFree && <p className="flex items-center gap-1.5 text-sm leading-snug text-sub"><Clock size={15} className="shrink-0" aria-hidden />All courts are busy. These 4 play on the first court that opens.</p>}
          {freeCourts.length > 0 && [...freeCourts].sort((x, y) => Number(y.id === ex.court_id) - Number(x.id === ex.court_id)).map((c, i) => (
            <Button key={c.id} size={i === 0 ? 'lg' : 'sm'} variant={i === 0 ? 'primary' : 'secondary'} disabled={!!sending && sending !== c.id} className={`w-full ${sending === c.id ? 'sending' : ''} ${i === 0 ? 'btn-shine' : ''}`} onClick={() => assign(c.id)}>
              {sending === c.id ? <>Sending to {c.name}<ArrowRight size={18} className="nudge-right" /></> : <>Start on {c.name}</>}
            </Button>
          ))}
          <button type="button" onClick={() => setMore(v => !v)} aria-expanded={more} className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-[var(--radius-btn)] text-sm font-semibold text-sub hover:text-ink">
            {more ? 'Fewer choices' : 'Other choices'}<ChevronDown size={16} className={`transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          {more && (
            <div className="space-y-2.5 rounded-[var(--radius-btn)] border border-line p-2.5">
              <div className="grid grid-cols-3 gap-2">
                <Button size="sm" variant="secondary" disabled={!!sending} onClick={() => draw('partners')} title="Same 4 players, new partners"><Shuffle size={16} />New partners</Button>
                <Button size="sm" variant="secondary" disabled={!!sending} onClick={() => draw('names')} title="Draw 4 other names from players with the same place in line"><Dices size={16} />Other names</Button>
                <Button size="sm" variant="secondary" disabled={!!sending} onClick={() => onManual(proposal.team_a, proposal.team_b)}><UserRoundCog size={16} />By hand</Button>
              </div>
              <p className="text-xs leading-snug text-sub">New partners keeps these 4. Other names picks 4 others who waited as long.</p>
              <div className="flex items-center gap-2 text-xs text-sub">
                <span className="shrink-0">Chance to win</span>
                <span className="tnum w-9 text-right">{winA}%</span>
                <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-team-b" aria-label={`Team A has a ${winA}% chance to win`}><div className="bg-team-a-ink/80" style={{ width: `${winA}%` }} /></div>
                <span className="tnum w-9">{100 - winA}%</span>
              </div>
              {!freeCourts.length && !anyFree && <p className="text-xs leading-snug text-sub">If no court opens in {minutes(Math.max(0, proposal.expires_at - Date.now()))}, draw again so new arrivals can play.</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setWhy(true)}><HelpCircle size={16} />Why these teams?</Button>
                <DrawHelp className="h-9 px-2 text-xs" />
              </div>
            </div>
          )}
        </div>
      )}

      <Sheet open={why} onClose={() => setWhy(false)} title="Why these teams?" wide>
        <div className="space-y-4 text-sm">
          <p className="text-sub">{ex.algorithm === 'manual' ? `Picked by hand. Reason: ${proposal.override_reason ?? '—'}` : `${MODE_LABEL[ex.mode]}. ${ex.rule ?? 'Players who waited longest play first.'}`}</p>
          <div className="card divide-y divide-line">
            {(ex.players ?? []).map(p => (
              <div key={p.id} className="flex items-center gap-3 px-3 py-2">
                <Avatar name={p.name} size={28} />
                <span className="min-w-0 flex-1 truncate">{p.name}{p.mandatory && <span className="ml-2 rounded-[4px] bg-lime/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-lime">Must play</span>}</span>
                <span className="tnum text-xs text-sub">waited {minutes(p.waited_seconds * 1000)} · {p.games_played} games · {p.rating}</span>
              </div>
            ))}
          </div>
          {ex.chosen && ex.algorithm !== 'manual' && (
            <dl className="grid grid-cols-2 gap-2">
              {[
                ['Team A average', Math.round(ex.chosen.avg_a)], ['Team B average', Math.round(ex.chosen.avg_b)],
                ['Rating gap', Math.round(ex.chosen.gap)], ['Splits compared', ex.candidates],
                ['Repeat partners', ex.chosen.partner_repeats], ['Repeat opponents', ex.chosen.opponent_repeats],
              ].map(([k, v]) => <div key={k} className="card px-3 py-2"><dt className="text-xs text-sub">{k}</dt><dd className="tnum text-lg font-semibold">{v}</dd></div>)}
            </dl>
          )}
          {!!proposal.explanation.bypassed?.length && (
            <p className="text-sub">Waiting one more game: {proposal.explanation.bypassed.map(id => byId.get(id)?.display_name ?? 'a player').join(', ')}. They play first next time.</p>
          )}
          <p className="text-xs text-mute">Draw #{ex.seed} · {proposal.explanation.algorithm}</p>
        </div>
      </Sheet>
    </section>
  )
}
