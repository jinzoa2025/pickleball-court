import { useEffect, useState } from 'react'
import { useOp } from '@/lib/session'
import { isGameComplete } from '@/domain/scoring'
import { Button, Segmented, Sheet, Toggle } from '@/components/ui'

interface Props {
  open: boolean; onClose: () => void; sessionId: string
  /** the session's "play to" for new games */
  sessionTarget: number
  /** a game on court: its target can change too */
  game?: { id: string; court: string; target: number; score_a: number; score_b: number } | null
}

/** Change "play to" while playing: for the game on this court, for new games, or both. */
export function TargetSheet({ open, onClose, sessionId, sessionTarget, game }: Props) {
  const { run, pendingName } = useOp()
  const [target, setTarget] = useState(String(game?.target ?? sessionTarget))
  const [nextGames, setNextGames] = useState(true)
  useEffect(() => { if (open) { setTarget(String(game?.target ?? sessionTarget)); setNextGames(true) } }, [open, game?.target, sessionTarget])
  const n = Number(target)
  const tooLow = !!game && n !== game.target && isGameComplete(game.score_a, game.score_b, n)
  const same = game ? n === game.target && (!nextGames || n === sessionTarget) : n === sessionTarget
  const save = async () => {
    const ok = await run('setTarget', { session_id: sessionId, target: n, ...(game ? { match_id: game.id, next_games: nextGames } : {}) }, {
      success: game ? (nextGames ? `${game.court} and new games now play to ${n}.` : `${game.court} now plays to ${n}.`) : `New games now play to ${n}.`,
    })
    if (ok) onClose()
  }
  return (
    <Sheet open={open} onClose={onClose} title={game ? `Play to on ${game.court}` : 'Play to'}
      footer={<><Button variant="ghost" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button className="flex-1" busy={pendingName === 'setTarget'} disabled={same || tooLow} onClick={save}>Save</Button></>}>
      <Segmented label="Play to" value={target} onChange={setTarget} options={['11', '15', '21'].map(v => ({ value: v, label: `${v} points` }))} />
      {game
        ? <p className="mt-2 text-sm text-sub">This game keeps its score of {game.score_a}–{game.score_b}. You still win by 2.</p>
        : <p className="mt-2 text-sm text-sub">Games already on court keep their number. Tap "To" on a court to change that game.</p>}
      {tooLow && <p className="mt-2 text-sm text-err">The score {game!.score_a}–{game!.score_b} already wins a game to {n}. Pick a higher number.</p>}
      {game && <div className="mt-3"><Toggle checked={nextGames} onChange={setNextGames} label="Use it for new games too" hint={`New games now play to ${sessionTarget}.`} /></div>}
    </Sheet>
  )
}
