import { applyPoint, isGameComplete } from '@/domain/scoring'
import { serveLost, serveOf, type Serve } from '@/domain/serve'
import type { ClubState } from './model'

/**
 * Offline saving. When the club server cannot be reached, these changes are kept on this device in order,
 * shown at once, and sent when the connection is back. Each keeps its request id, so a change that already
 * reached the server is never counted twice. Anything else (drawing teams, settings) still needs a connection.
 */
export const OFFLINE_OPS = new Set(['recordScore', 'setServe', 'finalizeMatch', 'checkIn', 'checkOut', 'setResting'])

export interface OutItem { name: string; args: Record<string, unknown>; at: number }

const key = (clubId: string) => `picklehub.outbox.v1.${clubId}`
const stateKey = (clubId: string) => `picklehub.state.v1.${clubId}`

export function loadOutbox(clubId: string): OutItem[] {
  try { const v = JSON.parse(localStorage.getItem(key(clubId)) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
export function saveOutbox(clubId: string, items: OutItem[]) {
  if (items.length) localStorage.setItem(key(clubId), JSON.stringify(items)); else localStorage.removeItem(key(clubId))
  window.dispatchEvent(new CustomEvent('ph:outbox', { detail: items.length }))
}

/** The last club state seen, so the app still opens with the session when there is no signal. */
export function loadSavedState(clubId: string): ClubState | undefined {
  try { return JSON.parse(localStorage.getItem(stateKey(clubId)) ?? 'null') ?? undefined } catch { return undefined }
}
export function saveState(clubId: string, s: ClubState) {
  try { localStorage.setItem(stateKey(clubId), JSON.stringify(s)) } catch { /* storage full: the app still works online */ }
}
export function forgetClub(clubId: string) { localStorage.removeItem(key(clubId)); localStorage.removeItem(stateKey(clubId)) }

type Applied = { state: ClubState; reply: unknown } | { error: string }

/** What a change does to the club state, worked out on this device the same way the server will. */
export function applyLocal(s: ClubState, name: string, a: Record<string, unknown>, now: number): Applied {
  const live = s.live
  if (!live) return { error: 'No session is running on this device.' }
  const match = (id: unknown) => live.matches.find(m => m.id === id)
  const teamsOf = (id: string) => ({ A: live.match_players.filter(x => x.match_id === id && x.team === 'A' && x.active !== 0).map(x => x.player_id),
    B: live.match_players.filter(x => x.match_id === id && x.team === 'B' && x.active !== 0).map(x => x.player_id) })
  const withLive = (l: Partial<NonNullable<ClubState['live']>>): ClubState => ({ ...s, live: { ...live, ...l } })
  const setQueue = (pid: string, patch: Partial<(typeof live.queue)[number]> | null, add?: (typeof live.queue)[number]) => {
    const has = live.queue.some(q => q.player_id === pid)
    if (!has && add) return [...live.queue, add]
    return live.queue.map(q => (q.player_id === pid ? { ...q, ...patch } : q))
  }
  const nextOrder = () => Math.max(0, ...live.queue.map(q => q.queue_order)) + 1
  switch (name) {
    case 'recordScore': {
      const m = match(a.match_id)
      if (!m || (m.status !== 'assigned' && m.status !== 'in_progress')) return { error: 'This game is no longer on court.' }
      const r = applyPoint(m.score_a, m.score_b, m.target_points, a.team as 'A' | 'B', a.delta as 1 | -1)
      if (!r.ok) return { error: r.reason ?? 'That score cannot be saved.' }
      const v = m.version + 1
      const nm = { ...m, score_a: r.a!, score_b: r.b!, version: v, status: 'in_progress' as const, started_at: m.started_at ?? now }
      return { state: withLive({ matches: live.matches.map(x => (x.id === m.id ? nm : x)) }), reply: { id: m.id, score_a: r.a, score_b: r.b, version: v, status: 'in_progress' } }
    }
    case 'setServe': {
      const m = match(a.match_id)
      if (!m || a.action !== 'lost') return { error: 'This needs a connection.' }
      if (isGameComplete(m.score_a, m.score_b, m.target_points)) return { error: 'The game is already won. Save the result or undo.' }
      const teams = teamsOf(m.id)
      const cur = serveOf(live.session.config.serve?.[m.id], teams)
      const next: Serve = serveLost(cur, teams, m.score_a, m.score_b)
      const v = m.version + 1
      const nm = { ...m, version: v, status: 'in_progress' as const, started_at: m.started_at ?? now }
      return { state: withLive({ matches: live.matches.map(x => (x.id === m.id ? nm : x)), session: { ...live.session, config: { ...live.session.config, serve: { ...live.session.config.serve, [m.id]: next } } } }),
        reply: { id: m.id, score_a: m.score_a, score_b: m.score_b, version: v, status: 'in_progress', serve: next } }
    }
    case 'finalizeMatch': {
      const m = match(a.match_id)
      if (!m || (m.status !== 'assigned' && m.status !== 'in_progress')) return { error: 'This game is no longer on court.' }
      if (!isGameComplete(m.score_a, m.score_b, m.target_points)) return { error: 'The game is not won yet.' }
      const winner = m.score_a > m.score_b ? 'A' : 'B'
      const ps = live.match_players.filter(x => x.match_id === m.id && x.active !== 0)
      const order = [...ps].sort((x, y) => Number(y.team === winner) - Number(x.team === winner))
      let o = nextOrder(), queue = live.queue
      for (const p of order) queue = queue.map(q => (q.player_id === p.player_id ? { ...q, state: q.state === 'left' ? q.state : 'waiting', eligible_since: now, queue_order: o++, games_played: q.games_played + 1, reserved_match_id: null } : q))
      const nm = { ...m, status: 'completed' as const, winning_team: winner as 'A' | 'B', ended_at: now, version: m.version + 1 }
      return { state: withLive({ matches: live.matches.map(x => (x.id === m.id ? nm : x)), queue, match_players: live.match_players.map(x => (x.match_id === m.id ? { ...x, active: 0 } : x)) }),
        reply: { id: m.id, winning_team: winner, score_a: m.score_a, score_b: m.score_b, ranked: !!m.ranked, changes: [], offline: true } }
    }
    case 'checkIn': {
      const pid = String(a.player_id)
      const q = live.queue.find(x => x.player_id === pid)
      if (q && q.state !== 'left') return { state: s, reply: { player_id: pid, state: q.state } }
      const row = { player_id: pid, state: 'waiting' as const, checked_in_at: now, eligible_since: now, queue_order: nextOrder(), games_played: q?.games_played ?? 0, bypass_count: 0, total_wait_seconds: q?.total_wait_seconds ?? 0, reserved_match_id: null }
      return { state: withLive({ queue: q ? setQueue(pid, row) : setQueue(pid, null, row) }), reply: { player_id: pid, state: 'waiting' } }
    }
    case 'checkOut': {
      const pid = String(a.player_id)
      const q = live.queue.find(x => x.player_id === pid)
      if (!q || q.state === 'left') return { state: s, reply: { player_id: pid, state: 'left' } }
      if (q.state === 'reserved' || q.state === 'playing') return { error: 'This player is on court. Finish or cancel the match first.' }
      return { state: withLive({ queue: setQueue(pid, { state: 'left' }) }), reply: { player_id: pid, state: 'left' } }
    }
    case 'setResting': {
      const pid = String(a.player_id)
      const q = live.queue.find(x => x.player_id === pid)
      if (!q || q.state === 'left') return { error: 'Check this player in first.' }
      const resting = a.resting === true
      return { state: withLive({ queue: setQueue(pid, resting ? { state: 'resting' } : { state: 'waiting', eligible_since: now, queue_order: nextOrder(), bypass_count: 0 }) }),
        reply: { player_id: pid, state: resting ? 'resting' : 'waiting' } }
    }
  }
  return { error: 'This needs a connection.' }
}

/** Changes still waiting to be sent, laid over a state that came from the server. */
export function withPending(s: ClubState, items: OutItem[]): ClubState {
  let cur = s
  for (const it of items) {
    const r = applyLocal(cur, it.name, it.args, it.at)
    if ('state' in r) cur = r.state
  }
  return cur
}
