export interface Streak { kind: 'win' | 'loss'; count: number }

/** The run of wins or losses at the end of a player's games, newest first. Two or more in a row counts as a streak. */
export function streakOf(newestFirst: boolean[]): Streak | null {
  if (newestFirst.length === 0) return null
  const first = newestFirst[0]
  let n = 0
  while (n < newestFirst.length && newestFirst[n] === first) n++
  return n >= 2 ? { kind: first ? 'win' : 'loss', count: n } : null
}

/** Friendly words for a streak. A losing run is told kindly, with a nudge for the next game. */
export function streakText(s: Streak): { title: string; body: string } {
  if (s.kind === 'win') return { title: `${s.count} wins in a row`, body: s.count >= 5 ? 'You are on fire. Keep it going!' : 'You are on a winning streak. Nice play!' }
  return { title: `${s.count} tough games in a row`, body: 'Every player has these runs. The next game is a fresh start.' }
}

export const STREAK_SQL = `SELECT CASE WHEN mp.team = m.winning_team THEN 1 ELSE 0 END AS won FROM match_players mp JOIN matches m ON m.id = mp.match_id
  WHERE mp.player_id = ? AND m.status = 'completed' AND m.winning_team IS NOT NULL ORDER BY m.ended_at DESC LIMIT 50`
