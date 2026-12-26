/**
 * The tournament screen, shared by the club app and the live link players open without signing in.
 * Groups with standings, the bracket, and a list of matches (playing now, up next, finished).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Crown, MapPin, Trophy } from 'lucide-react'
import {
  bracketMade, champion, formatLine, hasBracket, hasGroups, isDouble, phase, resolve, roundName, standings,
  type TData, type TMatch, type TResolved, type TSrc,
} from '@/domain/tournament'
import { Segmented } from '@/components/ui'

type Tab = 'groups' | 'bracket' | 'matches'
export interface ViewProps {
  data: TData
  /** Tapping a match opens the score sheet. Left out for people who cannot score. */
  onMatch?: (m: TMatch) => void
  /** Extra things under the title, like admin buttons. */
  actions?: React.ReactNode
  /** Shown in the groups tab when every group game is in, for admins to start the bracket. */
  knockoutCard?: React.ReactNode
  bracketTools?: React.ReactNode
}

export function useTeamName(d: TData) {
  return useMemo(() => {
    const m = new Map(d.teams.map(t => [t.id, t.name]))
    return (id: string | null | undefined) => (id ? m.get(id) ?? 'Team' : '')
  }, [d.teams])
}

export function TournamentView({ data: d, onMatch, actions, knockoutCard, bracketTools }: ViewProps) {
  const r = useMemo(() => resolve(d), [d])
  const name = useTeamName(d)
  const ph = phase(d, r)
  const champ = champion(d, r)
  const tabs: { value: Tab; label: string }[] = [
    ...(hasGroups(d.format) ? [{ value: 'groups' as Tab, label: d.groups.length > 1 ? 'Groups' : 'Standings' }] : []),
    ...(hasBracket(d.format) ? [{ value: 'bracket' as Tab, label: 'Bracket' }] : []),
    { value: 'matches', label: 'Matches' },
  ]
  const [tab, setTab] = useState<Tab>(bracketMade(d) ? 'bracket' : hasGroups(d.format) ? 'groups' : 'bracket')
  const live = d.matches.filter(m => r.get(m.id)!.status === 'live')

  return (
    <div>
      <p className="text-sm text-sub">{formatLine(d)} · {d.teams.length} teams</p>
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
      {champ && (
        <div className="win-badge mt-4 flex items-center gap-3 rounded-[var(--radius-card)] border border-gold/50 bg-gold/10 p-4">
          <Crown size={28} className="shrink-0 text-gold" aria-hidden />
          <div className="min-w-0"><div className="text-xs font-bold uppercase tracking-wider text-gold">Champion</div><div className="text-xl font-bold leading-tight">{name(champ)}</div></div>
        </div>
      )}
      {!champ && ph === 'done' && hasGroups(d.format) && (
        <div className="mt-4 rounded-[var(--radius-card)] border border-gold/50 bg-gold/10 p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-gold">Group winners</div>
          <ul className="mt-1 space-y-0.5">{d.groups.map(g => <li key={g} className="text-base font-semibold">Group {g}: {name(standings(d, g)[0]?.team)}</li>)}</ul>
        </div>
      )}
      {live.length > 0 && (
        <section className="mt-4" aria-label="Playing now">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-lime"><span className="live-dot size-2 rounded-full bg-lime" />Playing now</h2>
          <div className="grid gap-2 sm:grid-cols-2">{live.map(m => <MatchRow key={m.id} d={d} m={m} x={r.get(m.id)!} r={r} name={name} onMatch={onMatch} />)}</div>
        </section>
      )}
      {tabs.length > 1 && <div className="mt-4"><Segmented label="Show" value={tab} onChange={setTab} options={tabs} /></div>}
      <div className="mt-4">
        {tab === 'groups' && <Groups d={d} r={r} name={name} onMatch={onMatch} knockoutCard={ph === 'groups_done' ? knockoutCard : undefined} />}
        {tab === 'bracket' && (bracketMade(d) ? <Bracket d={d} r={r} name={name} onMatch={onMatch} tools={bracketTools} />
          : <div className="card p-5 text-center"><Trophy className="mx-auto text-mute" size={28} aria-hidden /><p className="mt-2 text-base font-semibold">The bracket starts after the groups</p>
            <p className="mt-1 text-sm text-sub">The top {d.advance} from each group go on. {ph === 'groups_done' ? 'Every group game is in.' : 'Group games are still being played.'}</p></div>)}
        {tab === 'matches' && <Matches d={d} r={r} name={name} onMatch={onMatch} />}
      </div>
    </div>
  )
}

// ---- groups ---------------------------------------------------------------------

function Groups({ d, r, name, onMatch, knockoutCard }: { d: TData; r: Map<string, TResolved>; name: (id?: string | null) => string; onMatch?: (m: TMatch) => void; knockoutCard?: React.ReactNode }) {
  const goOn = hasBracket(d.format)
  const ph = phase(d, r)
  return (
    <div className="space-y-5">
      {knockoutCard}
      <div className="grid gap-5 lg:grid-cols-2">
        {d.groups.map(g => {
          const rows = standings(d, g)
          const games = d.matches.filter(m => m.stage === 'group' && m.group === g)
          const left = games.filter(m => !m.score).length
          return (
            <section key={g} aria-label={`Group ${g}`}>
              <div className="card overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-line bg-elev/60 px-4 py-2.5">
                  <h3 className="text-lg font-bold">{d.groups.length > 1 ? `Group ${g}` : 'Standings'}</h3>
                  <span className="text-sm text-sub">{left ? `${left} ${left === 1 ? 'game' : 'games'} left` : 'All games in'}</span>
                </div>
                <ol>
                  {rows.map(s => {
                    const through = goOn && s.rank <= d.advance
                    return (
                      <li key={s.team} className={`flex gap-3 border-b border-line/70 px-4 py-3 last:border-b-0 ${through && ph !== 'groups' ? 'bg-lime/5' : ''}`}>
                        <span className="display tnum w-6 shrink-0 pt-0.5 text-center text-[1.375rem] leading-none text-sub">{s.rank}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-base font-semibold leading-snug">{name(s.team)}</span>
                            {through && ph !== 'groups' && <span className="rounded-[4px] bg-lime/15 px-1.5 py-0.5 text-xs font-bold text-lime">Goes on</span>}
                          </div>
                          <div className="tnum mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-sub">
                            <span>Won {s.w}, lost {s.l}</span>
                            <span>Pts diff {s.diff > 0 ? `+${s.diff}` : s.diff}</span>
                          </div>
                          {s.form.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1" aria-label={`Results: ${s.form.map(f => (f === 'W' ? 'won' : 'lost')).join(', ')}`}>
                            {s.form.map((f, i) => <span key={i} className={`flex size-6 items-center justify-center rounded-[4px] text-xs font-bold ${f === 'W' ? 'bg-team-b text-team-b-ink' : 'bg-err-bg text-err'}`}>{f}</span>)}
                          </div>}
                        </div>
                        <div className="shrink-0 text-right"><div className="display tnum text-[1.375rem] leading-none">{s.pf}</div><div className="mt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-mute">Pts</div></div>
                      </li>
                    )
                  })}
                </ol>
              </div>
              <details className="group mt-2" open={!!onMatch && left > 0}>
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-1 text-[0.9375rem] font-semibold text-lime">
                  <span className="transition group-open:rotate-90" aria-hidden>›</span>{d.groups.length > 1 ? `Group ${g} games` : 'Games'} ({games.length})
                </summary>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  {[...games].sort((x, y) => x.round - y.round || x.order - y.order).map(m => <MatchRow key={m.id} d={d} m={m} x={r.get(m.id)!} r={r} name={name} onMatch={onMatch} />)}
                </div>
              </details>
            </section>
          )
        })}
      </div>
      <p className="text-sm text-mute">Teams are ranked by wins. If two teams have the same wins, the winner of their game goes first. After that, point difference, then points scored.</p>
    </div>
  )
}

// ---- match rows (lists) -----------------------------------------------------------

function srcText(s: TSrc, r: Map<string, TResolved>): string {
  if ('win' in s || 'lose' in s) {
    const n = r.get('win' in s ? s.win : s.lose)?.num
    return `${'win' in s ? 'Winner' : 'Loser'} of match ${n ?? '?'}`
  }
  return 'To be decided'
}

export function MatchRow({ d, m, x, r, name, onMatch }: { d: TData; m: TMatch; x: TResolved; r: Map<string, TResolved>; name: (id?: string | null) => string; onMatch?: (m: TMatch) => void }) {
  const tap = onMatch && (x.status === 'ready' || x.status === 'live' || x.status === 'done') ? () => onMatch(m) : undefined
  const label = m.stage === 'group' ? `${d.groups.length > 1 ? `Group ${m.group} · ` : ''}${roundName(d, m)}` : roundName(d, m)
  const side = (id: string | null | undefined, src: TSrc, score: number | undefined, won: boolean) => (
    <div className={`flex min-h-9 items-center gap-2 ${x.status === 'done' && !won ? 'text-sub' : ''}`}>
      <span className={`min-w-0 flex-1 truncate text-base ${won ? 'font-bold' : ''} ${id === undefined ? 'italic text-mute' : ''}`}>{id === undefined ? srcText(src, r) : id === null ? 'Bye' : name(id)}</span>
      {score !== undefined && <span className={`display tnum min-w-8 rounded-[4px] px-1.5 text-center text-[1.25rem] leading-8 ${won ? 'bg-lime text-on-lime' : 'bg-elev'}`}>{score}</span>}
    </div>
  )
  const Tag = tap ? 'button' : 'div'
  return (
    <Tag type={tap ? 'button' : undefined} onClick={tap} aria-label={tap ? `Match ${x.num ?? ''}: ${name(x.a)} against ${name(x.b)}. ${x.status === 'done' ? 'Change score' : 'Enter score'}` : undefined}
      className={`card block w-full px-3.5 py-2.5 text-left ${x.status === 'live' ? 'border-lime/60 shadow-[var(--shadow-glow)]' : ''} ${tap ? 'transition hover:border-lime/50 active:scale-[.99]' : ''}`}>
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-sub">
        {x.num && <span className="font-bold text-ink">Match {x.num}</span>}<span>{label}</span>
        {x.status === 'live' && <span className="flex items-center gap-1 font-bold uppercase tracking-wide text-lime"><span className="live-dot size-1.5 rounded-full bg-lime" />Live{m.court ? <><MapPin size={12} aria-hidden />{m.court}</> : null}</span>}
        {tap && x.status !== 'done' && <span className="ml-auto font-semibold text-lime">Enter score</span>}
      </div>
      {side(x.a, m.a, m.score?.[0], x.status === 'done' && x.winner === x.a)}
      {side(x.b, m.b, m.score?.[1], x.status === 'done' && x.winner === x.b)}
    </Tag>
  )
}

// ---- matches tab --------------------------------------------------------------------

function Matches({ d, r, name, onMatch }: { d: TData; r: Map<string, TResolved>; name: (id?: string | null) => string; onMatch?: (m: TMatch) => void }) {
  const order = (m: TMatch) => (m.stage === 'group' ? 0 : 10_000) + (r.get(m.id)!.num ?? 0)
  const byStatus = (s: string[]) => d.matches.filter(m => s.includes(r.get(m.id)!.status)).sort((x, y) => order(x) - order(y))
  const next = byStatus(['ready'])
  const done = byStatus(['done']).reverse()
  const waiting = byStatus(['waiting']).filter(m => !m.ifNeeded || r.get('F1')?.status === 'done')
  const block = (title: string, list: TMatch[], empty?: string) => (
    <section className="mt-5 first:mt-0">
      <h2 className="mb-2 text-lg font-bold">{title} <span className="text-sub">({list.length})</span></h2>
      {list.length ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{list.map(m => <MatchRow key={m.id} d={d} m={m} x={r.get(m.id)!} r={r} name={name} onMatch={onMatch} />)}</div>
        : empty ? <p className="text-sm text-sub">{empty}</p> : null}
    </section>
  )
  return (
    <div>
      {block('Up next', next, done.length ? 'No match is ready right now. The next ones start when the games before them finish.' : 'No match is ready yet.')}
      {waiting.length > 0 && <p className="mt-3 text-sm text-sub">{waiting.length} more {waiting.length === 1 ? 'match waits' : 'matches wait'} for earlier results.</p>}
      {block('Finished', done, 'No scores yet.')}
    </div>
  )
}

// ---- bracket --------------------------------------------------------------------------

function Bracket({ d, r, name, onMatch, tools }: { d: TData; r: Map<string, TResolved>; name: (id?: string | null) => string; onMatch?: (m: TMatch) => void; tools?: React.ReactNode }) {
  const bracket = d.matches.filter(m => m.stage === 'bracket')
  const seedOf = useMemo(() => new Map((d.seeds ?? []).map((id, i) => [id, i + 1])), [d.seeds])
  const sides: { key: 'W' | 'L' | 'F'; title: string }[] = isDouble(d.format)
    ? [{ key: 'W', title: 'Winners bracket' }, { key: 'L', title: 'Losers bracket' }, { key: 'F', title: 'Final' }]
    : [{ key: 'W', title: '' }]
  return (
    <div className="space-y-6">
      {tools}
      {sides.map(({ key, title }) => {
        const ms = bracket.filter(m => m.side === key)
        if (!ms.length) return null
        const rounds = [...new Set(ms.map(m => m.round))].sort((a, b) => a - b)
        const cols = rounds.map(rd => ms.filter(m => m.round === rd).sort((a, b) => a.order - b.order))
        if (key === 'F') {
          const shown = ms.filter(m => r.get(m.id)!.status !== 'skipped')
          return (
            <section key={key} aria-label={title}>
              <h2 className="mb-2 text-lg font-bold">{title}</h2>
              <div className="flex flex-wrap gap-4">{shown.map(m => (
                <div key={m.id}><div className="mb-1 text-sm font-semibold text-sub">{roundName(d, m)}</div>
                  <BracketCard m={m} x={r.get(m.id)!} name={name} seedOf={seedOf} r={r} onMatch={onMatch} /></div>))}</div>
              {ms.some(m => m.ifNeeded && r.get(m.id)!.status !== 'skipped') && <p className="mt-2 text-sm text-mute">Game 2 is played only if the team from the losers bracket wins game 1, so both teams have lost twice.</p>}
            </section>
          )
        }
        const first = cols[0].length
        const now = cols.findIndex(c => c.some(m => ['ready', 'live'].includes(r.get(m.id)!.status)))
        return (
          <section key={key} aria-label={title || 'Bracket'}>
            {title && <h2 className="mb-2 text-lg font-bold">{title}</h2>}
            {cols.length > 1 && <p className="mb-2 text-sm text-mute sm:hidden">Swipe sideways to see the next rounds.</p>}
            <ScrollTo col={now}>
              <div className="flex w-max gap-0">
                {cols.map((col, ci) => {
                  const nextCount = cols[ci + 1]?.length
                  const pairs = nextCount !== undefined && nextCount * 2 === col.length
                  const groups = pairs ? col.reduce<TMatch[][]>((a, m, i) => (i % 2 ? a[a.length - 1].push(m) : a.push([m]), a), []) : col.map(m => [m])
                  return (
                    <div key={ci} className="flex flex-col">
                      <div className="mb-2 h-6 truncate pr-6 text-sm font-semibold text-sub">{roundName(d, col[0])}</div>
                      <div className="flex flex-1 flex-col justify-around" style={{ minHeight: `${first * 6.5}rem` }}>
                        {groups.map((g, gi) => (
                          <div key={gi} className="relative flex flex-1 flex-col justify-around pr-6">
                            {g.map(m => <div key={m.id} className="relative py-1.5 pl-3">
                              {ci > 0 && <span className="absolute left-0 top-1/2 h-px w-3 bg-line" aria-hidden />}
                              <BracketCard m={m} x={r.get(m.id)!} name={name} seedOf={seedOf} r={r} onMatch={onMatch} />
                              {nextCount !== undefined && !pairs && <span className="absolute -right-6 top-1/2 h-px w-6 bg-line" aria-hidden />}
                            </div>)}
                            {pairs && g.length === 2 && <span className="pointer-events-none absolute right-3 top-1/4 bottom-1/4 w-3 rounded-r-[3px] border-y border-r border-line" aria-hidden />}
                            {pairs && g.length === 2 && <span className="absolute right-0 top-1/2 h-px w-3 bg-line" aria-hidden />}
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </ScrollTo>
          </section>
        )
      })}
      {onMatch && <p className="text-sm text-mute">Tap a match to enter or change its score.</p>}
    </div>
  )
}

/** Opens the bracket at the round being played now, so players see their next match without hunting for it. */
function ScrollTo({ col, children }: { col: number; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const done = useRef(false)
  useEffect(() => {
    const el = box.current
    if (!el || done.current || col <= 0) return
    done.current = true
    const target = el.firstElementChild?.children[col] as HTMLElement | undefined
    if (target) el.scrollLeft = Math.max(0, target.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft - 16)
  }, [col])
  return <div ref={box} className="bracket-scroll -mx-4 overflow-x-auto px-4 pb-2 lg:mx-0 lg:px-0">{children}</div>
}

function BracketCard({ m, x, name, seedOf, r, onMatch }: { m: TMatch; x: TResolved; name: (id?: string | null) => string; seedOf: Map<string, number>; r: Map<string, TResolved>; onMatch?: (m: TMatch) => void }) {
  if (x.status === 'empty') return <div className="h-[4.75rem] w-[13.5rem]" aria-hidden />
  const tap = onMatch && (x.status === 'ready' || x.status === 'live' || x.status === 'done') ? () => onMatch(m) : undefined
  const row = (id: string | null | undefined, src: TSrc, score: number | undefined) => {
    const won = x.status === 'done' && x.winner === id
    const lost = x.status === 'done' && !won
    return (
      <div className={`flex h-[2.3rem] items-stretch ${lost ? 'opacity-70' : ''}`}>
        {id && <span className="tnum flex w-7 shrink-0 items-center justify-center bg-elev text-xs text-sub">{seedOf.get(id) ?? ''}</span>}
        <span className={`flex min-w-0 flex-1 items-center truncate px-2 ${id ? 'text-[0.9375rem]' : 'text-sm italic text-mute'} ${won ? 'font-bold' : ''}`}>
          <span className="truncate">{id === undefined ? srcText(src, r) : id === null ? 'Bye' : name(id)}</span></span>
        <span className={`display tnum flex w-9 shrink-0 items-center justify-center text-[1.125rem] ${won ? 'bg-lime text-on-lime' : score !== undefined ? 'bg-elev' : ''}`}>{score ?? ''}</span>
      </div>
    )
  }
  const Tag = tap ? 'button' : 'div'
  return (
    <div className="relative flex items-center gap-1.5">
      <span className="tnum w-5 shrink-0 text-right text-xs text-mute">{x.num ?? ''}</span>
      {x.status === 'live' && <span className="absolute -top-2 left-8 z-10 flex items-center gap-1 rounded-[3px] bg-lime px-1 text-[0.625rem] font-bold uppercase leading-4 text-on-lime">Live{m.court ? ` · ${m.court}` : ''}</span>}
      <Tag type={tap ? 'button' : undefined} onClick={tap}
        aria-label={tap ? `Match ${x.num}: ${name(x.a)} against ${name(x.b)}. ${x.status === 'done' ? 'Change score' : 'Enter score'}` : undefined}
        className={`relative block w-[12.25rem] overflow-hidden rounded-[6px] border bg-surf text-left ${x.status === 'live' ? 'border-lime shadow-[var(--shadow-glow)]' : 'border-line'} ${x.status === 'bye' ? 'opacity-60' : ''} ${tap ? 'transition hover:border-lime/60 active:scale-[.98]' : ''}`}>
        {row(x.a, m.a, m.score?.[0])}
        <div className="h-px bg-line" />
        {row(x.b, m.b, m.score?.[1])}
      </Tag>
    </div>
  )
}

