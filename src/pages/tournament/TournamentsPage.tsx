import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { renderSVG } from 'uqr'
import { ArrowLeft, Copy, ExternalLink, Pencil, Plus, Share2, Trash2, Trophy, Undo2 } from 'lucide-react'
import { knockoutSeeds, standings, type TMatch } from '@/domain/tournament'
import { can, useAuth, useClub, useOp } from '@/lib/session'
import { liveLink, useTournament, useTournaments } from '@/lib/tournament'
import { Button, Empty, Sheet, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { SetupSheet } from './SetupSheet'
import { ScoreSheet } from './ScoreSheet'
import { TournamentView } from './TournamentView'
import { TournamentCard } from './TournamentEntry'


export function TournamentsPage() {
  const { auth } = useAuth()
  const club = useClub()
  const list = useTournaments()
  const nav = useNavigate()
  const [make, setMake] = useState(false)
  const admin = can(auth?.role, 'admin')
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="display text-[2rem]">Tournaments</h1>
        {admin && <Button onClick={() => setMake(true)}><Plus size={18} />New tournament</Button>}
      </div>
      <p className="mt-1 text-sm text-sub">Round robin groups, then single or double elimination brackets. Players can follow scores live on their phones.</p>
      <div className="mt-5">
        {list.isLoading ? <Spinner /> : list.error ? <Empty title="Could not load tournaments" body={list.error instanceof Error ? list.error.message : undefined}><Button onClick={() => list.refetch()}>Try again</Button></Empty>
          : !list.data?.length ? <Empty title="No tournaments yet" body={admin ? 'Make one with your teams. PickleHub makes the groups, the games and the bracket.' : 'When the club runs a tournament, you will see it here.'}>
            {admin && <Button size="lg" onClick={() => setMake(true)}><Plus size={18} />New tournament</Button>}</Empty>
          : <ul className="grid gap-3 sm:grid-cols-2">{list.data.map(t => <li key={t.id}><TournamentCard t={t} /></li>)}</ul>}
      </div>
      {make && <SetupSheet players={club.data?.players ?? []} onClose={() => setMake(false)} onMade={id => nav(`/tournaments/${id}`)} />}
    </div>
  )
}

export function TournamentPage() {
  const { id = '' } = useParams()
  const { auth } = useAuth()
  const club = useClub()
  const q = useTournament(id)
  const { run, pendingName } = useOp()
  const nav = useNavigate()
  const [match, setMatch] = useState<string | null>(null)
  const [edit, setEdit] = useState(false)
  const [share, setShare] = useState(false)
  const [del, setDel] = useState(false)
  const [knock, setKnock] = useState(false)
  const admin = can(auth?.role, 'admin'), scorer = can(auth?.role, 'scorer')
  const courts = useMemo(() => (club.data?.courts ?? []).filter(c => c.active).map(c => c.name), [club.data?.courts])

  if (q.isLoading) return <Spinner />
  if (!q.data) return <Empty title="Tournament not found" body={q.error instanceof Error ? q.error.message : undefined}><Link to="/tournaments" className="text-lime underline">All tournaments</Link></Empty>
  const t = q.data, d = t.data
  const m = match ? d.matches.find(x => x.id === match) : undefined
  const bracketScored = d.matches.some(x => x.stage === 'bracket' && x.score)
  const hasBracketGames = d.matches.some(x => x.stage === 'bracket')
  const name = (tid: string) => d.teams.find(x => x.id === tid)?.name ?? 'Team'

  return (
    <div>
      <Link to="/tournaments" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-sub hover:text-ink"><ArrowLeft size={17} />All tournaments</Link>
      <h1 className="display text-[1.875rem] leading-tight">{t.name}</h1>
      <TournamentView data={d} onMatch={scorer ? (x: TMatch) => setMatch(x.id) : undefined}
        actions={<>
          <Button variant="secondary" size="sm" onClick={() => setShare(true)}><Share2 size={15} />Live link for players</Button>
          {admin && <Button variant="secondary" size="sm" onClick={() => setEdit(true)}><Pencil size={15} />Change</Button>}
          {admin && <Button variant="ghost" size="sm" onClick={() => setDel(true)}><Trash2 size={15} />Delete</Button>}
        </>}
        knockoutCard={admin ? (
          <div className="card border-lime/50 p-4">
            <p className="text-base font-semibold">Every group game is in.</p>
            <p className="mt-1 text-sm text-sub">The top {d.advance} from each group go on to the bracket.</p>
            <Button className="mt-3" size="lg" onClick={() => setKnock(true)}><Trophy size={18} />Start the bracket</Button>
          </div>
        ) : undefined}
        bracketTools={admin && hasBracketGames && d.groups.length > 0 && !bracketScored ? (
          <Button variant="ghost" size="sm" busy={pendingName === 'tournamentKnockout'} onClick={() => run('tournamentKnockout', { id, undo: true }, { success: 'Bracket taken away. Group scores can change again.' })}><Undo2 size={15} />Undo the bracket</Button>
        ) : undefined} />

      {m && <ScoreSheet tid={id} d={d} m={m} courts={courts} onClose={() => setMatch(null)} />}
      {edit && <SetupSheet players={club.data?.players ?? []} edit={{ id, name: t.name, data: d }} onClose={() => setEdit(false)} />}
      {share && <ShareSheet name={t.name} url={liveLink(t.share_key)} onClose={() => setShare(false)} />}
      {knock && (
        <Sheet open onClose={() => setKnock(false)} title="Start the bracket"
          footer={<><Button variant="ghost" className="flex-1" onClick={() => setKnock(false)}>Not yet</Button>
            <Button className="flex-[2]" busy={pendingName === 'tournamentKnockout'} onClick={async () => { if (await run('tournamentKnockout', { id }, { success: 'The bracket is ready.' })) setKnock(false) }}>Start the bracket</Button></>}>
          <p className="text-sm text-sub">These teams go on, in seed order. Group scores are locked once the bracket starts, until you undo it.</p>
          <ol className="mt-3 space-y-1">{knockoutSeeds(d).map((tid, i) => <li key={tid} className="flex gap-2 text-base"><span className="tnum w-6 text-sub">{i + 1}</span><span className="font-semibold">{name(tid)}</span>
            <span className="ml-auto text-sm text-sub">{d.groups.length > 1 ? `Group ${d.groupOf[tid]}, ` : ''}{ordinal(standings(d, d.groupOf[tid]).find(s => s.team === tid)?.rank ?? 0)}</span></li>)}</ol>
        </Sheet>
      )}
      <Sheet open={del} onClose={() => setDel(false)} title="Delete tournament"
        footer={<><Button variant="ghost" className="flex-1" onClick={() => setDel(false)}>Keep it</Button>
          <Button variant="danger" className="flex-1" busy={pendingName === 'deleteTournament'} onClick={async () => { if (await run('deleteTournament', { id }, { success: 'Tournament deleted.' })) nav('/tournaments') }}>Delete</Button></>}>
        <p className="text-base text-sub">{t.name} and all its scores go away, and the live link stops working. Open play games and ratings are not touched.</p>
      </Sheet>
    </div>
  )
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`

function ShareSheet({ name, url, onClose }: { name: string; url: string; onClose: () => void }) {
  const toast = useToast()
  const svg = useMemo(() => renderSVG(url, { ecc: 'L', boostEcc: true, border: 4, pixelSize: 10, whiteColor: '#ffffff', blackColor: '#000000' }), [url])
  const text = `Follow ${name} live: groups, bracket and scores.`
  const send = async () => {
    if (navigator.share) { try { await navigator.share({ title: name, text, url }); return } catch (e) { if ((e as Error).name === 'AbortError') return } }
    await navigator.clipboard.writeText(`${text}\n${url}`); toast.show('Message and link copied. Paste them in your group chat.')
  }
  return (
    <Sheet open onClose={onClose} title="Live link for players" footer={<Button className="flex-1" size="lg" onClick={send}><Share2 size={18} />Send to a group chat</Button>}>
      <p className="text-base text-sub">Anyone with this link can watch the groups, bracket and scores on their phone. They do not need to sign in, and they cannot change anything.</p>
      <p className="mt-3 break-all rounded-[var(--radius-card)] border border-line bg-bg p-3 text-base font-semibold text-lime">{url}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={async () => { await navigator.clipboard.writeText(url); toast.show('Link copied.') }}><Copy size={15} />Copy link</Button>
        <a href={url} target="_blank" rel="noreferrer" className="btn-secondary inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-elev px-4 text-[0.9375rem] text-ink"><ExternalLink size={15} />Open it</a>
      </div>
      <p className="mt-5 text-sm font-semibold">Or let players scan it from your phone</p>
      <div className="mx-auto mt-2 w-full max-w-[240px] rounded-[10px] bg-white p-3">
        <div className="[&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} role="img" aria-label="Live link QR code" />
      </div>
    </Sheet>
  )
}
