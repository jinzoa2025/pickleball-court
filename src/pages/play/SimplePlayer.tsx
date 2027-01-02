import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Camera, ChevronDown, LogOut, MapPin, Pause, Play as PlayIcon, QrCode } from 'lucide-react'
import type { ClubState, PlayerRow } from '@/lib/model'
import { useOp } from '@/lib/session'
import { Button, Sheet } from '@/components/ui'
import type { MyCall } from './YouAreUp'

/** About how long one game takes when the session has none finished yet. */
const GUESS_GAME_MIN = 12

const first = (p?: PlayerRow) => p?.display_name.split(' ')[0] ?? 'a player'
const joinNames = (names: string[]) => names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/**
 * The player's whole screen in Simple mode: one big card that says what to do now.
 * Not checked in, your place in line with a rough wait, the court to go to, or resting.
 * Everything else (courts, line, results) is one tap away under "Show everything".
 */
export function SimplePlayer({ s, byId, call, standbyUntil, onShowAll, court }: {
  s: ClubState; byId: Map<string, PlayerRow>; call: MyCall | null; standbyUntil: number | null; onShowAll: () => void
  /** the player's own court card, shown right under the big card while they play */
  court?: React.ReactNode
}) {
  const { run, pendingName } = useOp()
  const [scan, setScan] = useState(false)
  const live = s.live!, pid = s.me.player_id
  if (!pid) return null
  const me = byId.get(pid)
  const q = live.queue.find(x => x.player_id === pid && x.state !== 'left')
  const args = { session_id: live.session.id, player_id: pid }
  const waiting = live.queue.filter(x => x.state === 'waiting').sort((a, b) => a.eligible_since - b.eligible_since || a.queue_order - b.queue_order)
  const place = q?.state === 'waiting' ? waiting.findIndex(x => x.player_id === pid) + 1 : 0
  const courts = Math.max(1, live.courts.filter(c => c.available).length)
  const done = live.matches.filter(m => m.status === 'completed' && m.ended_at)
  const lengths = done.map(m => (m.ended_at! - (m.started_at ?? m.assigned_at)) / 60_000).filter(x => x > 2 && x < 60)
  const gameMin = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : GUESS_GAME_MIN
  // drawn for the next game but not on court yet
  const nextUp = live.proposal && [...live.proposal.team_a, ...live.proposal.team_b].includes(pid) ? live.proposal : null

  let tone: 'go' | 'soon' | 'wait' | 'off' = 'wait'
  let head = '', sub = ''
  if (call) {
    tone = 'go'
    const mine = call.teams[call.myTeam].filter(p => p.id !== pid), theirs = call.teams[call.myTeam === 'A' ? 'B' : 'A']
    head = `Go to ${call.court}`
    sub = `You play with ${joinNames(mine.map(p => first(p)))} against ${joinNames(theirs.map(p => first(p)))}.`
  } else if (!q) {
    tone = 'off'
    head = 'Not checked in yet'
    sub = 'At the courts, scan the check-in code, or tap your name on the check-in screen.'
  } else if (q.state === 'resting') {
    tone = 'off'
    head = 'You are resting'
    sub = 'Tap Back in when you are ready to play again.'
  } else if (standbyUntil !== null && q.state === 'waiting') {
    head = `Number ${place} in line`
    sub = standbyUntil ? `Play starts at ${new Date(standbyUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Your place is saved.` : 'Play starts soon. Your place is saved.'
  } else if (nextUp) {
    tone = 'soon'
    const myTeam = nextUp.team_a.includes(pid) ? nextUp.team_a : nextUp.team_b
    const other = myTeam === nextUp.team_a ? nextUp.team_b : nextUp.team_a
    const court = nextUp.explanation.court_name
    head = "You're in the next game"
    sub = `${court ? `On ${court}. ` : ''}With ${joinNames(myTeam.filter(x => x !== pid).map(x => first(byId.get(x))))} against ${joinNames(other.map(x => first(byId.get(x))))}. Get your paddle ready.`
  } else if (q.state === 'waiting') {
    const before = Math.floor((place - 1) / 4)
    tone = before === 0 ? 'soon' : 'wait'
    head = `Number ${place} in line`
    if (before === 0) sub = 'You play in the next game. Get your paddle ready.'
    else {
      const mins = Math.max(5, Math.round(Math.ceil(before / courts) * gameMin / 5) * 5)
      sub = `About ${before} ${before === 1 ? 'game' : 'games'} before yours, roughly ${mins} minutes.`
    }
  } else {
    tone = 'go'
    head = 'On court now'
  }

  // your most recent finished game tonight
  const last = done.filter(m => live.match_players.some(x => x.match_id === m.id && x.player_id === pid)).sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0))[0]
  let lastLine: string | null = null
  if (last && last.winning_team) {
    const myMp = live.match_players.find(x => x.match_id === last.id && x.player_id === pid)!
    const won = last.winning_team === myMp.team
    const partner = live.match_players.find(x => x.match_id === last.id && x.team === myMp.team && x.player_id !== pid)
    const hi = Math.max(last.score_a, last.score_b), lo = Math.min(last.score_a, last.score_b)
    lastLine = `Your last game: you ${won ? 'won' : 'lost'} ${hi}–${lo}${partner ? ` with ${first(byId.get(partner.player_id))}` : ''}.`
  }

  return (
    <>
      <section className={`simple-card simple-${tone} card mt-3 p-5 text-center`} aria-live="polite">
        <p className="text-base font-semibold text-sub">{me?.display_name ?? s.me.label}</p>
        {call && <MapPin size={36} className="mx-auto mt-2 text-lime" aria-hidden />}
        <h2 className={`mt-1 font-bold leading-tight ${call ? 'text-[2.75rem] text-lime' : 'text-[2rem]'}`}>{head}</h2>
        {sub && <p className="mt-2 text-lg leading-snug">{sub}</p>}
        <div className="mt-5 grid gap-2.5">
          {!q && !call && <Button size="lg" className="w-full text-lg" onClick={() => setScan(true)}><QrCode size={22} />Check in</Button>}
          {q?.state === 'resting' && <Button size="lg" className="w-full text-lg" busy={pendingName === 'setResting'} onClick={() => run('setResting', { ...args, resting: false }, { success: 'You are back in line.' })}><PlayIcon size={20} />Back in</Button>}
          {q?.state === 'waiting' && (
            <div className="grid grid-cols-2 gap-2.5">
              <Button size="lg" variant="secondary" busy={pendingName === 'setResting'} onClick={() => run('setResting', { ...args, resting: true }, { success: 'Resting. Tap Back in when you are ready.' })}><Pause size={20} />Rest</Button>
              <Button size="lg" variant="secondary" busy={pendingName === 'checkOut'} onClick={() => run('checkOut', args, { success: 'You left the line. See you next time.' })}><LogOut size={20} />Leave</Button>
            </div>
          )}
          {q?.state === 'resting' && <Button size="lg" variant="secondary" busy={pendingName === 'checkOut'} onClick={() => run('checkOut', args, { success: 'You left the line. See you next time.' })}><LogOut size={20} />Leave</Button>}
        </div>
      </section>
      {court}
      {lastLine && <p className="card mt-3 p-4 text-center text-lg">{lastLine}</p>}
      <button type="button" onClick={onShowAll} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-surf text-base font-semibold text-sub">
        Show courts, line and everything<ChevronDown size={18} aria-hidden />
      </button>
      {scan && <ScanSheet onClose={() => setScan(false)} />}
    </>
  )
}

interface Detector { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type DetectorCtor = new (o: { formats: string[] }) => Detector

/**
 * Check in from inside the app: the camera reads the check-in code, then the normal check-in page takes over.
 * Phones whose browser cannot read codes get the plain steps for the phone camera instead.
 */
function ScanSheet({ onClose }: { onClose: () => void }) {
  const nav = useNavigate()
  const video = useRef<HTMLVideoElement>(null)
  const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector
  const [err, setErr] = useState<string | null>(Ctor ? null : 'none')
  useEffect(() => {
    if (!Ctor) return
    let stream: MediaStream | null = null, stop = false
    const det = new Ctor({ formats: ['qr_code'] })
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (stop) return
        const v = video.current!
        v.srcObject = stream; await v.play()
        while (!stop) {
          const codes = await det.detect(v).catch(() => [])
          const m = codes.map(c => c.rawValue.match(/\/q\/([a-z0-9]+)/i) ?? c.rawValue.match(/[?&]k=([a-z0-9]+)/i)).find(Boolean)
          if (m) { stop = true; onClose(); nav(`/q/${m[1].toLowerCase()}`); return }
          await new Promise(r => setTimeout(r, 250))
        }
      } catch { if (!stop) setErr('camera') }
    })()
    return () => { stop = true; stream?.getTracks().forEach(t => t.stop()) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Sheet open onClose={onClose} title="Check in" footer={<Button size="lg" variant="secondary" className="w-full" onClick={onClose}>Close</Button>}>
      {err ? (
        <div className="space-y-3 text-lg leading-snug">
          <p>{err === 'camera' ? 'The camera did not open here.' : 'This phone checks in with its own camera.'}</p>
          <ol className="list-decimal space-y-2 pl-6">
            <li>Open your phone's <b>Camera</b>.</li>
            <li>Point it at the check-in code at the courts.</li>
            <li>Tap the link that shows up.</li>
          </ol>
          <p className="text-base text-sub">No phone handy? Tap your name on the check-in screen, or ask the organizer.</p>
        </div>
      ) : (
        <div className="space-y-3 text-center">
          <p className="flex items-center justify-center gap-2 text-lg"><Camera size={20} aria-hidden />Point the camera at the check-in code.</p>
          <video ref={video} playsInline muted className="mx-auto aspect-square w-full max-w-sm rounded-[var(--radius-card)] bg-black object-cover" />
        </div>
      )}
    </Sheet>
  )
}
