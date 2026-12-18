import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Crown } from 'lucide-react'
import { DIVISIONS } from '@/domain/elo'
import { leaderboard, type BoardRow } from '@/domain/stats'
import { FORMAT_LABEL, type Gender, type MatchFormat } from '@/domain/types'
import { useClub, useResults } from '@/lib/session'
import { toHistory, toPlayer, toResults } from '@/lib/model'
import { ordinal, pct, signed } from '@/lib/format'
import { Avatar, DivisionBadge, Empty, Segmented, Select, Spinner } from '@/components/ui'
import { asset } from '@/lib/format'
import { RatingsHelp } from '@/components/RatingsHelp'

type PeriodKey = 'all' | 'month' | 'week'

export function RankingsPage() {
  const club = useClub()
  const res = useResults()
  const [period, setPeriod] = useState<PeriodKey>('all')
  const [gender, setGender] = useState<Gender | 'all'>('all')
  const [format, setFormat] = useState<MatchFormat | 'all'>('all')
  const board = useMemo(() => {
    if (!club.data || !res.data) return null
    const now = Date.now()
    const from = period === 'week' ? now - 7 * 864e5 : period === 'month' ? now - 30 * 864e5 : undefined
    return leaderboard(club.data.players.map(toPlayer), toResults(res.data), toHistory(res.data),
      { minGames: period === 'all' ? club.data.settings.min_rank_games : Math.min(3, club.data.settings.min_rank_games), gender, format, period: from ? { from } : {} })
  }, [club.data, res.data, period, gender, format])
  if (club.isLoading || res.isLoading) return <Spinner />
  if (!board || !club.data) return null
  const top = board.ranked.slice(0, 3)
  const rest = board.ranked.slice(3)
  const metric = board.metric
  const minGames = club.data.settings.min_rank_games
  const tiedAt = (rank: number) => board.ranked.filter(x => x.rank === rank).length > 1

  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <div><div className="eyebrow">Ranked arena</div>
        <h1 className="display text-[1.75rem] leading-tight">Rankings</h1></div>
      </div>
      <RatingsHelp variant="card" className="mt-3" />
      <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_180px_200px]">
        <Segmented label="Period" value={period} onChange={setPeriod} options={[{ value: 'all', label: 'All time' }, { value: 'month', label: '30 days' }, { value: 'week', label: '7 days' }]} />
        <Select aria-label="Gender" value={gender} onChange={e => setGender(e.target.value as Gender | 'all')}>
          <option value="all">Everyone</option><option value="male">Men</option><option value="female">Women</option>
        </Select>
        <Select aria-label="Format" value={format} onChange={e => setFormat(e.target.value as MatchFormat | 'all')} disabled={period === 'all'}>
          <option value="all">All formats</option>{(Object.keys(FORMAT_LABEL) as MatchFormat[]).map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
        </Select>
      </div>
      <p className="mt-2 text-xs text-mute">{metric === 'rating' ? `Places go by rating, 1st to last, for everyone with a ranked game. When ratings are equal, the bigger point difference (points won minus points lost) ranks higher. Players who match on both share a place. A yellow "games played" tag means the rating is still settling until that player has ${club.data.settings.min_rank_games} ranked games.` : 'Ranked by rating gained in this period, with at least 3 ranked games in it. Equal gains go to the bigger point difference.'}</p>

      {!board.ranked.length ? (
        <div className="mt-5"><Empty title="No rankings yet" body="Ranked games build the board. Casual games never change ratings." image={asset('images/paddle.webp')} /></div>
      ) : (
        <>
          <ol className="mt-5 grid grid-cols-3 items-end gap-2" aria-label="Top three">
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

      <h2 className="display mb-2 mt-7 text-[1.25rem]">Divisions</h2>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {DIVISIONS.map((d, i) => (
          <div key={d.name} className="card flex flex-col items-center gap-1 px-2 py-3 text-center">
            <DivisionBadge division={d.name} size="lg" />
            <span className="tnum text-xs text-sub">{i === 0 ? 'under 1200' : `${d.min}+`}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

const photoOf = (r: BoardRow) => r.player.photo_key ?? null
/** point difference, like "+18 pts" or "−4 pts" */
const diffText = (d: number) => `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)} pts`

function Podium({ r, tied, metric, need }: { r: BoardRow; tied: boolean; metric: 'rating' | 'change'; need: number }) {
  // every 1st place card is tall with a crown, so a tie for 1st looks equal wherever the card sits
  const place = r.rank
  const tall = place === 1
  const h = tall ? 'pt-6 pb-4' : 'pt-4 pb-3'
  return (
    <li className={`card relative flex flex-col items-center px-2 text-center ${h} ${place === 1 ? 'border-lime/50 shadow-[var(--shadow-glow)]' : ''}`}>
      {place === 1 && <Crown size={20} className="absolute -top-3 text-lime" aria-hidden />}
      <Link to={`/players/${r.player.id}`} className="flex flex-col items-center">
        <span className={`display text-[0.9375rem] ${place === 1 ? 'text-lime' : 'text-sub'}`}>{tied ? `Tied ${ordinal(place)}` : ordinal(place)}</span>
        <Avatar name={r.player.display_name} photo={photoOf(r)} size={tall ? 56 : 44} />
        <span className="mt-1.5 line-clamp-2 text-[0.8125rem] font-semibold leading-tight">{r.player.display_name}</span>
        <span className={`display tnum mt-1 ${tall ? 'text-[1.875rem]' : 'text-[1.5rem]'}`}>{metric === 'rating' ? r.rating : signed(r.change)}</span>
        <span className="tnum mt-0.5 text-[0.6875rem] text-sub">{r.wins}–{r.losses} · {pct(r.win_rate)}</span>
        <span className="tnum text-[0.6875rem] text-mute" title="Points won minus points lost in ranked games">{diffText(r.diff)}</span>
        <DivisionBadge division={r.division} size="sm" />
        {r.provisional && need > 0 && <NewTag games={r.games} need={need} />}
      </Link>
    </li>
  )
}

/** Marks a player whose rating is still settling: fewer ranked games than the club asks for. */
function NewTag({ games, need }: { games: number; need: number }) {
  const left = need - games
  return <span className="mt-1 inline-flex items-center rounded-full border border-warn/40 bg-warn-bg px-1.5 py-px text-[0.625rem] font-semibold text-warn" title={`${left} more ranked ${left === 1 ? 'game' : 'games'} to settle the rating`}>{games} {games === 1 ? 'game' : 'games'} played</span>
}

function BoardLine({ r, metric, need = 0, unplaced, tied }: { r: BoardRow; metric: 'rating' | 'change'; need?: number; unplaced?: boolean; tied?: boolean }) {
  return (
    <li>
      <Link to={`/players/${r.player.id}`} className="flex min-h-14 items-center gap-3 px-3 py-2 hover:bg-ink/[.04]">
        <span className={`display tnum flex w-10 flex-col items-center text-center text-[1.0625rem] leading-tight ${unplaced ? 'text-mute' : 'text-sub'}`}>{unplaced ? '·' : ordinal(r.rank)}{tied && !unplaced && <span className="text-[0.5625rem] font-semibold uppercase tracking-wide text-mute">tied</span>}</span>
        <Avatar name={r.player.display_name} photo={photoOf(r)} size={34} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5"><span className="truncate text-[0.9375rem] font-medium">{r.player.display_name}</span>{r.provisional && need > 0 && !unplaced && <NewTag games={r.games} need={need} />}</div>
          <div className="tnum text-xs text-sub">{unplaced ? 'No ranked games yet' : `${r.wins}–${r.losses} · ${pct(r.win_rate)} · ${diffText(r.diff)}`}</div>
        </div>
        <DivisionBadge division={r.division} size="sm" />
        <span className="display tnum w-14 text-right text-[1.3125rem]">{metric === 'rating' ? r.rating : signed(r.change)}</span>
      </Link>
    </li>
  )
}
