import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight, History, Trophy } from 'lucide-react'
import type { MatchPlayerRow, MatchRow, PlayerRow, SessionCourtRow } from '@/lib/model'
import { shortName, signed } from '@/lib/format'
import { GameSheet } from '@/components/GameSheet'

const SHOW = 3

/** Games already finished in this session, newest first, one slim line each. Tap a line to see the result in a sheet, right here on Play. */
export function FinishedGames({ matches, mps, courts, byId, myId, now, tz, sessionTitle }: {
  tz?: string; sessionTitle?: string; matches: MatchRow[]; mps: MatchPlayerRow[]; courts: SessionCourtRow[]; byId: Map<string, PlayerRow>; myId: string | null; now: number
}) {
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const done = matches.filter(m => m.status === 'completed' && m.winning_team).sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0))
  if (!done.length) return null
  const list = all ? done : done.slice(0, SHOW)
  const court = (id: string) => courts.find(c => c.id === id)?.name ?? 'Court'
  const side = (mid: string, t: 'A' | 'B') => mps.filter(x => x.match_id === mid && x.team === t)
  const ago = (ms: number | null) => {
    if (!ms) return ''
    const m = Math.max(0, Math.round((now - ms) / 60_000))
    if (m < 1) return 'just now'
    if (m < 60) return `${m}m ago`
    return new Intl.DateTimeFormat(undefined, { timeZone: tz, ...(m < 12 * 60 ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' }).format(ms)
  }

  return (
    <section className="card overflow-hidden" aria-label="Finished games">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Trophy size={15} className="text-lime" aria-hidden />
        <h2 className="flex-1 text-sm font-semibold">Finished games <span className="tnum text-sub">· {done.length}</span></h2>
        <Link to="/history" className="flex min-h-9 items-center gap-1 text-xs font-semibold text-lime hover:underline"><History size={13} aria-hidden />All history</Link>
      </div>
      <ul className="divide-y divide-line">
        {list.map((m, i) => {
          const w = m.winning_team!, l = w === 'A' ? 'B' : 'A'
          const names = (t: 'A' | 'B') => side(m.id, t).map(x => shortName(byId.get(x.player_id)?.display_name ?? 'Player')).join(' & ')
          const mine = myId ? side(m.id, 'A').concat(side(m.id, 'B')).find(x => x.player_id === myId) : undefined
          const won = mine?.team === w
          return (
            <li key={m.id} className="fin-row" style={{ animationDelay: `${i * 40}ms` }}>
              <button type="button" onClick={() => setOpen(m.id)} aria-label={`${names(w)} beat ${names(l)}, ${Math.max(m.score_a, m.score_b)} to ${Math.min(m.score_a, m.score_b)}, on ${court(m.session_court_id)}`}
                className={`group grid w-full text-left grid-cols-[2.25rem_minmax(0,1fr)_auto_12px] items-center gap-2 px-3 py-1.5 transition-colors hover:bg-lime/5 active:bg-lime/10 ${mine ? (won ? 'bg-lime/[.06]' : 'bg-err/[.04]') : ''}`}>
                <span className="rounded-md border border-line bg-elev px-1 py-0.5 text-center text-[0.625rem] font-bold uppercase leading-tight text-sub" title={court(m.session_court_id)}>
                  {court(m.session_court_id).replace(/^court\s*/i, 'C')}
                </span>
                <span className="min-w-0 leading-tight">
                  <span className="block truncate text-[0.8125rem] font-semibold text-ink">{names(w)}</span>
                  <span className="block truncate text-[0.75rem] text-sub">beat {names(l)}</span>
                </span>
                <span className="text-right leading-tight">
                  <span className="display tnum block text-[1rem]"><span className="text-lime">{Math.max(m.score_a, m.score_b)}</span><span className="text-mute">–</span>{Math.min(m.score_a, m.score_b)}</span>
                  <span className="tnum block text-[0.625rem] text-mute">
                    {mine && m.ranked && mine.rating_delta != null ? <span className={mine.rating_delta >= 0 ? 'text-lime' : 'text-err'}>You {signed(mine.rating_delta)} · </span> : null}{ago(m.ended_at)}
                  </span>
                </span>
                <ChevronRight size={12} aria-hidden className="text-mute transition-transform group-hover:translate-x-0.5" />
              </button>
            </li>
          )
        })}
      </ul>
      {done.length > SHOW && (
        <button type="button" onClick={() => setAll(v => !v)} className="flex w-full min-h-9 items-center justify-center gap-1 border-t border-line text-xs font-semibold text-sub hover:text-ink">
          {all ? 'Show less' : `Show all ${done.length}`}<ChevronDown size={13} className={`transition-transform ${all ? 'rotate-180' : ''}`} aria-hidden />
        </button>
      )}
      {open && (() => {
        const m = done.find(x => x.id === open)
        return m ? <GameSheet m={{ ...m, court_name: m.court_name ?? court(m.session_court_id), session_title: m.session_title ?? sessionTitle }}
          players={mps.filter(x => x.match_id === m.id && x.active !== 0)} byId={byId} tz={tz} onClose={() => setOpen(null)} /> : null
      })()}
    </section>
  )
}
