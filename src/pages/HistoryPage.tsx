import { useMemo, useState } from 'react'
import { ChevronRight, Download } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import { clubSummary } from '@/domain/stats'
import { downloadCsv, toCsv } from '@/domain/csv'
import { FORMAT_LABEL } from '@/domain/types'
import { useClub, useResults } from '@/lib/session'
import { partsOf, toPlayer, toResults } from '@/lib/model'
import { dayKey, dayLabel, shortName, signed } from '@/lib/format'
import { Button, Empty, Select, Spinner, Stat } from '@/components/ui'
import { RatingsHelp } from '@/components/RatingsHelp'
import { Highlights } from './history/Highlights'
import { GameSheet } from '@/components/GameSheet'
import { DuprSheet } from './history/DuprSheet'

export function HistoryPage() {
  const club = useClub()
  const res = useResults()
  const [player, setPlayer] = useState('all')
  const [showCancelled, setShowCancelled] = useState(false)
  const [dupr, setDupr] = useState(false)
  const [params, setParams] = useSearchParams()
  const open = params.get('game')
  const setOpen = (id: string | null) => setParams(p => { const n = new URLSearchParams(p); if (id) n.set('game', id); else n.delete('game'); return n }, { replace: true })
  const s = club.data
  const tz = s?.club.timezone
  const results = useMemo(() => (res.data ? toResults(res.data) : []), [res.data])
  const summary = useMemo(() => (s ? clubSummary(s.players.map(toPlayer), results, s.club.timezone, { from: Date.now() - 30 * 864e5 }) : null), [s, results])
  if (club.isLoading || res.isLoading) return <Spinner />
  if (!s || !res.data || !summary) return null
  const byId = new Map(s.players.map(p => [p.id, p.display_name]))
  const name = (id: string) => byId.get(id) ?? 'Former player'
  const rows = res.data.matches.filter(m => (showCancelled || m.status === 'completed') && (player === 'all' || res.data!.match_players.some(x => x.match_id === m.id && x.player_id === player)))
  const mps = (mid: string, t: 'A' | 'B') => res.data!.match_players.filter(x => x.match_id === mid && x.team === t)
  const groups = new Map<string, typeof rows>()
  for (const m of rows) { const k = dayKey(m.ended_at ?? m.assigned_at, tz); groups.set(k, [...(groups.get(k) ?? []), m]) }

  const exportCsv = () => {
    const head = ['ended_at', 'session', 'court', 'format', 'ranked', 'status', 'team_a', 'team_b', 'score_a', 'score_b', 'winner', 'rating_change_a', 'rating_change_b', 'cancel_reason']
    const body = rows.map(m => {
      const a = mps(m.id, 'A'), b = mps(m.id, 'B')
      return [new Date(m.ended_at ?? m.assigned_at).toISOString(), m.session_title ?? '', m.court_name ?? '', FORMAT_LABEL[m.format], m.ranked ? 'yes' : 'no', m.status,
        a.map(x => name(x.player_id)).join(' & '), b.map(x => name(x.player_id)).join(' & '), m.score_a, m.score_b, m.winning_team ?? '',
        a[0]?.rating_delta ?? '', b[0]?.rating_delta ?? '', m.cancel_reason ?? '']
    })
    downloadCsv(`${s.club.slug}-results-${dayKey(Date.now(), tz)}.csv`, toCsv(head, body))
  }

  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <div><div className="eyebrow">Last 30 days</div><h1 className="display text-[1.75rem] leading-tight">History</h1></div>
        <div className="flex items-center gap-1.5">{s.dupr_ids && <Button variant="secondary" size="sm" onClick={() => setDupr(true)}>DUPR</Button>}<Button variant="secondary" size="sm" disabled={!rows.length} onClick={exportCsv}><Download size={17} />CSV</Button></div>
      </div>
      <RatingsHelp variant="card" className="mt-3" />
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Games" value={summary.games} accent />
        <Stat label="Active players" value={summary.active_players} />
        <Stat label="Avg wait" value={summary.avg_wait_min == null ? '—' : `${Math.round(summary.avg_wait_min)}m`} />
        <Stat label="Ranked share" value={summary.games ? `${Math.round((summary.ranked / summary.games) * 100)}%` : '—'} />
      </div>
      {summary.per_day.length > 0 && (
        <section className="card mt-3 p-3" aria-label="Games per day">
          <div className="h-32">
            <ResponsiveContainer>
              <BarChart data={summary.per_day} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                <XAxis dataKey="day" tickFormatter={d => d.slice(5)} stroke="#6F8577" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: 'rgba(210,248,117,.06)' }} contentStyle={{ background: '#14241C', border: '1px solid #22392C', borderRadius: 6, color: '#EDF5EF' }} formatter={v => [v, 'Games']} />
                <Bar dataKey="games" fill="#D2F875" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}
      <Highlights matches={rows} mps={res.data.match_players} name={name} photo={id => s.players.find(p => p.id === id)?.photo_key} tz={tz} onOpen={setOpen} />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Select aria-label="Player" value={player} onChange={e => setPlayer(e.target.value)} className="sm:max-w-xs">
          <option value="all">All players</option>{s.players.map(p => <option key={p.id} value={p.id}>{p.display_name}</option>)}
        </Select>
        <label className="flex min-h-11 items-center gap-2 text-sm text-sub"><input type="checkbox" className="size-4 accent-[#D2F875]" checked={showCancelled} onChange={e => setShowCancelled(e.target.checked)} />Show cancelled</label>
      </div>

      {!rows.length ? <div className="mt-5"><Empty title="No games yet" body="Finished games appear here with scores and rating changes." /></div> : (
        [...groups].map(([day, ms]) => (
          <section key={day} className="mt-5">
            <h2 className="mb-2 text-[0.8125rem] font-semibold uppercase tracking-wider text-sub">{dayLabel(ms[0].ended_at ?? ms[0].assigned_at, tz)} · {ms.length} {ms.length === 1 ? 'game' : 'games'}</h2>
            <ul className="card divide-y divide-line">
              {ms.map(m => (
                <li key={m.id}><button type="button" onClick={() => setOpen(m.id)} aria-label={`Open game: ${mps(m.id, 'A').map(x => name(x.player_id)).join(' and ')} against ${mps(m.id, 'B').map(x => name(x.player_id)).join(' and ')}`}
                  className={`group grid w-full grid-cols-[1fr_auto_1fr_14px] items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-lime/5 active:bg-lime/10 ${m.status === 'cancelled' ? 'opacity-55' : ''}`}>
                  {(['A', 'B'] as const).map((t, i) => {
                    const ps = mps(m.id, t), won = m.winning_team === t, d = ps[0]?.rating_delta
                    return (
                      <div key={t} className={`min-w-0 ${i ? 'order-3 text-right' : ''}`}>
                        <div className={`text-[0.8125rem] leading-tight ${won ? 'font-semibold text-ink' : 'text-sub'}`}>{ps.map(x => <span key={x.player_id} className="block break-words">{shortName(name(x.player_id))}</span>)}</div>
                        <div className="mt-0.5 text-[0.6875rem] text-mute">{m.ranked && d != null ? <><span className={d >= 0 ? 'text-lime' : 'text-err'}>{signed(d)}</span>{extras(ps[0]) && <span className="block leading-tight">{extras(ps[0])}</span>}</> : m.ranked ? '' : 'casual'}</div>
                      </div>
                    )
                  })}
                  <div className="order-2 text-center">
                    {m.status === 'cancelled' ? <span className="text-xs text-err">Cancelled</span>
                      : <span className="display tnum text-[1.1875rem]"><span className={m.winning_team === 'A' ? 'text-lime' : ''}>{m.score_a}</span><span className="text-mute">–</span><span className={m.winning_team === 'B' ? 'text-lime' : ''}>{m.score_b}</span></span>}
                    <div className="text-[0.625rem] uppercase tracking-wider text-mute">{m.court_name}</div>
                  </div>
                  <ChevronRight size={14} aria-hidden className="order-4 text-mute transition-transform group-hover:translate-x-0.5" />
                </button></li>
              ))}
            </ul>
          </section>
        ))
      )}
      {dupr && <DuprSheet s={s} matches={res.data.matches} mps={res.data.match_players} onClose={() => setDupr(false)} />}
      {open && (() => {
        const m = res.data!.matches.find(x => x.id === open)
        return m ? <GameSheet m={m} players={res.data!.match_players.filter(x => x.match_id === m.id)} byId={new Map(s.players.map(p => [p.id, p]))} tz={tz} onClose={() => setOpen(null)} /> : null
      })()}
    </div>
  )
}

/** The extras on top of a plain win or loss, like "Upset win, Big win", for a short line under the points. */
function extras(x?: { rating_parts?: string | null }) {
  const p = x ? partsOf(x).filter(y => y.k !== 'win' && y.k !== 'loss') : []
  return p.length ? p.map(y => y.label).join(', ') : ''
}
