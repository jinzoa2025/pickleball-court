import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { DUPR_HEAD, duprFile, type DuprGame } from '@/domain/dupr'
import { downloadCsv, toCsv } from '@/domain/csv'
import type { ClubState, MatchPlayerRow, MatchRow } from '@/lib/model'
import { dayKey } from '@/lib/format'
import { Button, Segmented, Sheet, Toggle } from '@/components/ui'
import { Link } from 'react-router-dom'

type Range = 'session' | 'week' | 'month'

/** Makes the file a DUPR club director uploads on dupr.com. Only games where all four players have a DUPR ID go in. */
export function DuprSheet({ s, matches, mps, onClose }: { s: ClubState; matches: MatchRow[]; mps: MatchPlayerRow[]; onClose: () => void }) {
  const [range, setRange] = useState<Range>('session')
  const [casual, setCasual] = useState(false)
  const ids = s.dupr_ids ?? {}
  const names = new Map(s.players.map(p => [p.id, p.display_name]))
  const done = matches.filter(m => m.status === 'completed' && m.ended_at)
  const lastSession = done.reduce<MatchRow | null>((x, m) => (!x || (m.ended_at ?? 0) > (x.ended_at ?? 0) ? m : x), null)?.session_id
  const picked = done.filter(m => range === 'session' ? m.session_id === lastSession : (m.ended_at ?? 0) >= Date.now() - (range === 'week' ? 7 : 30) * 864e5)
  const games: DuprGame[] = picked.map(m => ({ id: m.id, ended_at: m.ended_at!, ranked: !!m.ranked, score_a: m.score_a, score_b: m.score_b,
    a: mps.filter(x => x.match_id === m.id && x.team === 'A').map(x => x.player_id), b: mps.filter(x => x.match_id === m.id && x.team === 'B').map(x => x.player_id) }))
  const event = range === 'session' ? (picked[0]?.session_title ?? s.club.name) : s.club.name
  const file = useMemo(() => duprFile(games, id => names.get(id) ?? 'Former player', ids, { tz: s.club.timezone, event, casual }), [games, ids, casual, event])
  const save = () => downloadCsv(`${s.club.slug}-dupr-${dayKey(Date.now(), s.club.timezone)}.csv`, toCsv(DUPR_HEAD, file.rows))
  return (
    <Sheet open onClose={onClose} title="DUPR results file"
      footer={<Button className="flex-1" disabled={!file.ready} onClick={save}><Download size={17} />Save file with {file.ready} {file.ready === 1 ? 'game' : 'games'}</Button>}>
      <div className="space-y-4">
        <Segmented label="Games from" value={range} onChange={setRange} options={[{ value: 'session', label: 'Last session' }, { value: 'week', label: '7 days' }, { value: 'month', label: '30 days' }]} />
        <Toggle checked={casual} onChange={setCasual} label="Include casual games" hint="Off sends ranked games only." />
        <div className="card p-3 text-sm">
          <p><span className="display tnum text-lg">{file.ready}</span> {file.ready === 1 ? 'game is' : 'games are'} ready for DUPR.</p>
          {file.skipped > 0 && <p className="mt-1 text-sub">{file.skipped} {file.skipped === 1 ? 'game is' : 'games are'} left out because a player has no DUPR ID yet.</p>}
          {file.missing.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {file.missing.map(m => <li key={m.id}><Link to={`/players/${m.id}`} className="inline-flex rounded-full border border-warn/40 bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">{names.get(m.id) ?? 'Former player'}</Link></li>)}
            </ul>
          )}
          {file.missing.length > 0 && <p className="mt-2 text-xs text-sub">Add their DUPR ID in Players, then tap Edit on the player.</p>}
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-sub">
          <li>Save the file on this device.</li>
          <li>On a computer, sign in at dupr.com as your club’s director.</li>
          <li>Open your club, then Matches, Add Matches, Import Matches via CSV, and upload the file.</li>
        </ol>
      </div>
    </Sheet>
  )
}
