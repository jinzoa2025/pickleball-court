import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Crown, Sparkles } from 'lucide-react'
import { LADDER, startRank, type StarRank } from '@/domain/stars'

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V']
import { leaderboard, type BoardRow } from '@/domain/stats'
import { FORMAT_LABEL, type Gender, type MatchFormat } from '@/domain/types'
import { useClub, useResults } from '@/lib/session'
import { toHistory, toPlayer, toResults } from '@/lib/model'
import { ordinal, pct, signed } from '@/lib/format'
import { Avatar, DivisionBadge, Empty, RankTag, Segmented, Select, Spinner } from '@/components/ui'
import { asset } from '@/lib/format'
import { RatingsHelp } from '@/components/RatingsHelp'

type PeriodKey = 'all' | 'month' | 'week'

export function RankingsPage() {
  const club = useClub()
  const res = useResults()
  const [period, setPeriod] = useState<PeriodKey>('all')
  const [gender, setGender] = useState<Gender | 'all'>('all')
  const [format, setFormat] = useState<MatchFormat | 'all'>('all')
  const [focus, setFocus] = useState<string | null>(() => localStorage.getItem('ph-rank-focus'))
  const board = useMemo(() => {
    if (!club.data || !res.data) return null
    const now = Date.now()
    const from = period === 'week' ? now - 7 * 864e5 : period === 'month' ? now - 30 * 864e5 : undefined
    return leaderboard(club.data.players.map(toPlayer), toResults(res.data), toHistory(res.data),
      { minGames: period === 'all' ? club.data.settings.min_rank_games : Math.min(3, club.data.settings.min_rank_games), gender, format, period: from ? { from } : {},
        stars: new Map(club.data.players.flatMap(p => p.star ? [[p.id, p.star] as const] : [])) })
  }, [club.data, res.data, period, gender, format])
  if (club.isLoading || res.isLoading) return <Spinner />
  if (!board || !club.data) return null
  const top = board.ranked.slice(0, 3)
  const rest = board.ranked.slice(3)
  const metric = board.metric
  const minGames = club.data.settings.min_rank_games
  const everyone = [...board.ranked, ...board.provisional]
  const focusId = club.data.me.player_id && everyone.some(r => r.player.id === club.data!.me.player_id) ? club.data.me.player_id : focus && everyone.some(r => r.player.id === focus) ? focus : board.ranked[0]?.player.id ?? null
  const focusRow = everyone.find(r => r.player.id === focusId)
  const focusRank = focusRow ? focusRow.star ?? startRank() : null
  const tiedAt = (rank: number) => board.ranked.filter(x => x.rank === rank).length > 1

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h1 className="display text-[1.375rem] leading-none">Rankings</h1>
        <RatingsHelp variant="chip">
          <section>
            <h3 className="mb-1 font-bold">How places are decided</h3>
            <p className="text-sub">{metric === 'rating'
              ? `Places go by rank and stars, 1st to last, for everyone with a ranked game. When two players have the same rank and stars, the higher rating places first, then the bigger diff. Scored is every point a player's teams won in ranked games, and diff is points scored minus points given up. A yellow "New rating" tag means that player has played fewer than ${minGames} ranked games, so the rating can still move a lot. It shows how many games are left and goes away after that.`
              : 'For 30 days and 7 days, places go by rating gained in that period, for players with at least 3 ranked games in it. Equal gains go to the bigger point difference.'}</p>
          </section>
        </RatingsHelp>
      </div>
      <div className="mt-3 space-y-2">
        <Segmented label="Period" value={period} onChange={setPeriod} options={[{ value: 'all', label: 'All time' }, { value: 'month', label: '30 days' }, { value: 'week', label: '7 days' }]} />
        <div className="grid grid-cols-2 gap-2">
          <Select aria-label="Gender" className="!min-h-9 rounded-full text-[0.8125rem]" value={gender} onChange={e => setGender(e.target.value as Gender | 'all')}>
            <option value="all">Everyone</option><option value="male">Men</option><option value="female">Women</option>
          </Select>
          <Select aria-label="Format" className="!min-h-9 rounded-full text-[0.8125rem] disabled:opacity-60" value={format} onChange={e => setFormat(e.target.value as MatchFormat | 'all')} disabled={period === 'all'} title={period === 'all' ? 'Pick 30 days or 7 days to filter by format' : undefined}>
            <option value="all">All formats</option>{(Object.keys(FORMAT_LABEL) as MatchFormat[]).map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
          </Select>
        </div>
      </div>

      {!board.ranked.length ? (
        <div className="mt-4"><Empty title="No rankings yet" body="Ranked games build the board. Casual games never change ratings." image={asset('images/paddle.webp')} /></div>
      ) : (
        <>
          <ol className="mt-3 grid grid-cols-3 items-end gap-2" aria-label="Top three">
            {[top[1], top[0], top[2]].map((r, i) => r ? <Podium key={r.player.id} r={r} tied={tiedAt(r.rank)} metric={metric} need={metric === 'rating' ? minGames : 0} /> : <li key={i} />)}
          </ol>
          {rest.length > 0 && (
            <ol className="card mt-4 divide-y divide-line" start={4}>
              {rest.map(r => <BoardLine key={r.player.id} r={r} tied={tiedAt(r.rank)} metric={metric} need={metric === 'rating' ? minGames : 0} />)}
            </ol>
          )}
        </>
      )}

      {board.provisional.length > 0 && (
        <>
          <h2 className="display mb-2 mt-7 text-[1.25rem]">{metric === 'rating' ? 'Not played yet' : 'Still playing in'} <span className="text-sm font-medium normal-case tracking-normal text-sub">{metric === 'rating' ? 'a place comes with the first ranked game' : 'needs 3 ranked games in this period'}</span></h2>
          <ul className="card divide-y divide-line opacity-85">
            {board.provisional.map(r => <BoardLine key={r.player.id} r={r} metric={metric} unplaced />)}
          </ul>
        </>
      )}

      <h2 className="display mb-2 mt-7 text-[1.25rem]">Ranks</h2>
      <RankCard players={[...board.ranked, ...board.provisional].map(r => ({ id: r.player.id, name: r.player.display_name, rating: r.rating, star: r.star ?? startRank() }))} me={club.data.me.player_id} onPick={setFocus} focus={focusId} />
      <div className="card mt-2 overflow-hidden">
        <div className="grid grid-cols-[1.25rem_minmax(0,1fr)_3.25rem_3.25rem_2.75rem] items-center gap-x-2 border-b border-line px-3 py-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-mute">
          <span /><span>Tier</span><span className="text-center">Levels</span><span className="text-center">Stars</span><span className="text-right">Players</span>
        </div>
        <ol className="divide-y divide-line">
          {[...LADDER].reverse().map(d => {
            const here = [...board.ranked, ...board.provisional].filter(r => (r.star?.tier ?? 'Warrior') === d.tier).length
            const mine = focusRank?.tier === d.tier
            return (
              <li key={d.tier} className={`grid grid-cols-[1.25rem_minmax(0,1fr)_3.25rem_3.25rem_2.75rem] items-center gap-x-2 whitespace-nowrap px-3 py-2 text-sm ${mine ? 'bg-lime/10 shadow-[inset_3px_0_0_var(--color-lime)]' : ''}`}>
                <DivisionBadge division={d.tier} size="sm" />
                <span className="min-w-0 truncate font-semibold">{d.tier}{mine && <span className="ml-1.5 text-xs font-bold text-lime">{focusRank!.label.replace(d.tier, '').trim() || 'here'}</span>}</span>
                <span className="text-center text-xs text-sub">{d.divs ? `${ROMAN[d.divs]}–I` : '—'}</span>
                <span className="tnum text-center text-xs text-sub">{d.divs ? <>{d.stars}<span className="text-[#E0A82E]"> ★</span></> : <span className="text-[#E0A82E]">∞ ★</span>}</span>
                <span className={`tnum text-right text-xs ${here ? 'font-semibold text-ink' : 'text-mute'}`}>{here}</span>
              </li>
            )
          })}
        </ol>
      </div>
      <p className="mt-1.5 text-xs text-mute">Levels are the divisions in each tier, and stars are what each division needs. Win for a star, lose one on a loss. Fill the stars, then win once more to move up.</p>
    </div>
  )
}

/** One player's star rank like a game: tier and division, stars, and the wins to the next division. Shows your own when you are a player here. */
function RankCard({ players, me, focus, onPick }: { players: { id: string; name: string; rating: number; star: StarRank }[]; me: string | null; focus: string | null; onPick: (id: string) => void }) {
  const p = players.find(x => x.id === focus)
  if (!p) return null
  const r = p.star
  const mineIsLinked = !!me && me === p.id
  const wins = r.next ? r.need - r.stars + 1 : 1
  return (
    <section className="card relative overflow-hidden p-3">
      <div className="flex items-center justify-between gap-2 text-xs text-sub">
        {mineIsLinked ? <span className="font-semibold">Your rank</span> : (
          <select aria-label="Player" value={p.id} onChange={e => { onPick(e.target.value); localStorage.setItem('ph-rank-focus', e.target.value) }}
            className="min-w-0 max-w-[60%] truncate rounded-full border border-line bg-bg py-1 pl-3 pr-7 text-xs font-semibold text-ink">
            {players.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        <span className="tnum shrink-0">Rating <b className="font-semibold text-ink">{p.rating}</b></span>
      </div>
      <div className="mt-2.5 flex items-center gap-3">
        <DivisionBadge division={r.tier} size="lg" bare />
        <div className="min-w-0">
          <div className="display text-[1.5rem] leading-none">{r.label}</div>
          <div className="mt-1.5">{r.need ? <RankStars n={r.stars} of={r.need} /> : <RankStars n={Math.min(5, r.stars)} of={5} extra={r.stars} />}</div>
        </div>
      </div>
      <p className="mt-2.5 border-t border-line pt-2 text-xs text-sub">{r.next
        ? <><b className="tnum text-ink">{wins}</b> more {wins === 1 ? 'win' : 'wins'} to reach {r.next}, with no losses on the way.</>
        : <>Top tier. Every win adds a star.</>}</p>
    </section>
  )
}

function RankStars({ n, of, extra }: { n: number; of: number; extra?: number }) {
  return (
    <span className="inline-flex items-center gap-[3px]" aria-label={`${extra ?? n} stars`}>
      {Array.from({ length: of }, (_, i) => i).map(i => <svg key={i} width="14" height="14" viewBox="0 0 10 10" aria-hidden><path d="m5 .6 1.35 2.8 3.05.42-2.22 2.13.54 3.03L5 7.55 2.28 9l.54-3.03L.6 3.82l3.05-.42Z" className={i < n ? 'fill-[#E0A82E]' : 'fill-ink/15'} /></svg>)}
      {extra != null && extra > 5 && <span className="tnum ml-1 text-xs font-semibold text-sub">×{extra}</span>}
    </span>
  )
}

const photoOf = (r: BoardRow) => r.player.photo_key ?? null
/** point difference, like "+18 pts" or "−4 pts" */

/** Grandmaster, silver and bronze for the top three: a ring round the photo and a medal with the place. */
const MEDAL: Record<number, { ring: string; chip: string; ink: string }> = {
  1: { ring: 'linear-gradient(135deg,#FCE7A2 0%,#D9A93A 45%,#9C6B12 100%)', chip: 'linear-gradient(135deg,#FBE08A,#C8901F)', ink: '#3A2600' },
  2: { ring: 'linear-gradient(135deg,#F4F6F8 0%,#B9C2CB 45%,#7D8792 100%)', chip: 'linear-gradient(135deg,#EEF1F4,#9AA4AE)', ink: '#20262C' },
  3: { ring: 'linear-gradient(135deg,#F6C9A2 0%,#C27B45 45%,#7E4421 100%)', chip: 'linear-gradient(135deg,#F0BC8E,#A9642F)', ink: '#2E1405' },
}

function Podium({ r, tied, metric, need }: { r: BoardRow; tied: boolean; metric: 'rating' | 'change'; need: number }) {
  // every 1st place card is tall with a crown, so a tie for 1st looks equal wherever the card sits
  const place = r.rank
  const tall = place === 1
  const medal = MEDAL[Math.min(place, 3)]
  return (
    <li className={`card podium relative flex min-w-0 flex-col items-center overflow-hidden px-1.5 text-center ${tall ? 'pb-3.5 pt-6' : 'pb-3 pt-4'} ${tall ? 'border-[#D9A93A]/60 shadow-[0_10px_30px_-12px_rgba(217,169,58,.55)]' : ''}`}>
      <span className="pointer-events-none absolute inset-x-0 top-0 h-16 opacity-25" style={{ background: medal.ring, maskImage: 'linear-gradient(to bottom,#000,transparent)', WebkitMaskImage: 'linear-gradient(to bottom,#000,transparent)' }} aria-hidden />
      {place === 1 && <Crown size={20} className="absolute top-1.5 text-[#D9A93A]" aria-hidden />}
      <Link to={`/players/${r.player.id}`} className="relative flex w-full min-w-0 flex-col items-center">
        <span className="relative rounded-full p-[3px]" style={{ background: medal.ring }}>
          <span className="block rounded-full bg-surf p-[2px]"><Avatar name={r.player.display_name} photo={photoOf(r)} size={tall ? 58 : 46} zoom={false} /></span>
          <span className="tnum absolute -bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-px text-[0.6875rem] font-extrabold leading-tight shadow-sm" style={{ background: medal.chip, color: medal.ink }}>{tied ? `T-${ordinal(place)}` : ordinal(place)}</span>
        </span>
        <span className="mt-3 line-clamp-2 w-full break-words px-0.5 text-[0.8125rem] font-semibold leading-tight">{r.player.display_name}</span>
        {metric === 'rating'
          ? <span className="mt-1.5 flex items-center justify-center"><RankTag rank={r.star} size={tall ? 'lg' : 'md'} center /></span>
          : <span className={`display tnum mt-1 leading-none ${tall ? 'text-[1.875rem]' : 'text-[1.5rem]'}`}>{signed(r.change)}</span>}
        {metric === 'rating' && <span className="tnum mt-1 text-[0.6875rem] text-sub">Rating <b className="font-semibold text-ink">{r.rating}</b></span>}
        <span className="tnum mt-1.5 whitespace-nowrap text-[0.6875rem] text-sub">{r.wins}–{r.losses} · {pct(r.win_rate)}</span>
        <span className="tnum mt-0.5 whitespace-nowrap text-[0.6875rem] text-sub" title={`${r.pf} points scored, ${r.pa} given up in ranked games`}><b className="font-semibold text-ink">{r.pf}</b> scored</span>
        <span className={`tnum whitespace-nowrap text-[0.6875rem] ${r.diff > 0 ? 'text-lime' : r.diff < 0 ? 'text-err' : 'text-mute'}`} title="Points scored minus points given up in ranked games">{signedNum(r.diff)} diff</span>
        {metric !== 'rating' && <span className="mt-1.5 flex items-center justify-center"><RankTag rank={r.star} center /></span>}
        {r.provisional && need > 0 && <span className="mt-2 flex w-full justify-center px-0.5"><Settling games={r.games} need={need} center /></span>}
      </Link>
    </li>
  )
}

/** Marks a player whose rating is still new: a small amber tag that says how many ranked games are left, never a score out of 10. */
function Settling({ games, need, center }: { games: number; need: number; center?: boolean }) {
  const left = Math.max(1, need - games)
  const words = `${left} more ${left === 1 ? 'game' : 'games'}`
  return (
    <span className={`inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-full bg-warn/12 font-semibold leading-tight text-warn ${center ? 'px-1.5 py-0.5 text-[0.625rem]' : 'px-2 py-0.5 text-[0.6875rem]'}`}
      title={`New rating. It settles after ${need} ranked games. ${games} played so far.`} aria-label={`New rating. ${words} to settle it.`}>
      <Sparkles size={center ? 10 : 11} className="shrink-0" aria-hidden />
      <span>{center ? `New · ${left} to go` : `New rating · ${words}`}</span>
    </span>
  )
}

const signedNum = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`

function BoardLine({ r, metric, need = 0, unplaced, tied }: { r: BoardRow; metric: 'rating' | 'change'; need?: number; unplaced?: boolean; tied?: boolean }) {
  const settling = r.provisional && need > 0 && !unplaced
  return (
    <li>
      <Link to={`/players/${r.player.id}`} className="flex min-h-16 items-center gap-2.5 px-3 py-2.5 hover:bg-ink/[.04] max-[380px]:gap-2 max-[380px]:px-2.5">
        <span className={`tnum flex w-8 shrink-0 flex-col items-center text-center leading-none ${unplaced ? 'text-mute' : 'text-sub'}`}>
          {unplaced ? null : <span className="display text-[1.125rem]">{r.rank}<sup className="ml-px text-[0.55em] font-semibold">{ordinal(r.rank).replace(String(r.rank), '')}</sup></span>}
          {tied && !unplaced && <span className="mt-0.5 text-[0.5625rem] font-semibold uppercase tracking-wide text-mute">tied</span>}
        </span>
        <span className="shrink-0"><Avatar name={r.player.display_name} photo={photoOf(r)} size={36} /></span>
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 break-words text-[0.9375rem] font-semibold leading-tight">{r.player.display_name}</div>
          <div className="tnum mt-0.5 text-[0.75rem] leading-snug text-sub">{unplaced ? 'No ranked games yet' : <>{r.wins}–{r.losses} · {pct(r.win_rate)}</>}</div>
          {!unplaced && <div className="tnum text-[0.75rem] leading-snug text-sub" title={`${r.pf} points scored, ${r.pa} given up in ranked games`}><b className="font-semibold text-ink">{r.pf}</b> scored · <span className={r.diff > 0 ? 'text-lime' : r.diff < 0 ? 'text-err' : ''}>{signedNum(r.diff)} diff</span></div>}
          {settling && <div className="mt-1"><Settling games={r.games} need={need} /></div>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {unplaced
            ? <span className="tnum text-[0.75rem] text-sub">Rating <b className="font-semibold text-ink">{r.rating}</b></span>
            : metric === 'rating'
            ? <><RankTag rank={r.star} size="md" /><span className="tnum text-[0.6875rem] text-sub">Rating <b className="font-semibold text-ink">{r.rating}</b></span></>
            : <><span className="display tnum text-right text-[1.375rem] leading-none">{signed(r.change)}</span><RankTag rank={r.star} /></>}
        </div>
      </Link>
    </li>
  )
}
