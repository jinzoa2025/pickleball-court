/**
 * Auto draw: when a session has it on, a court that opens gets its next game at once, with no tap.
 * It runs on the server right after an action that can open a court or add waiting players
 * (a game saved, a player checked in or back from a rest, a court opened), so phones poll no more than before.
 * It uses the same draw and the same checks as the Draw teams button, so the court's rule (Beginners, Women's...)
 * and the fair queue still decide who plays. Teams drawn by hand and not started yet go on first.
 */
import { PHError } from '../domain/types'
import { assignMatch, generateProposal, standbyOf, type Ctx } from './ops'
import { parse, row, rows } from './util'

/** Actions after which a court may be free and enough players may be waiting. */
export const AUTO_DRAW_AFTER = new Set(['finalizeMatch', 'enterScore', 'confirmScore', 'checkIn', 'setResting', 'setCourtAvailable', 'addCourt', 'updateSession', 'setStandby', 'setCourtRule'])

export const autoDrawOn = (config: unknown) => parse<{ auto_draw?: unknown }>(config, {}).auto_draw === true

/** Fills free courts in the club's running session. Returns how many games it started. Never throws a club rule error. */
export async function autoFill(ctx: Ctx): Promise<number> {
  const s = await row<{ id: string; config: string }>(ctx.db, "SELECT id, config FROM sessions WHERE club_id = ? AND state = 'active' ORDER BY starts_at DESC LIMIT 1", ctx.clubId)
  if (!s || !autoDrawOn(s.config) || standbyOf(s)) return 0
  // the draw itself is an organizer's action; whoever saved the score only set it off
  const bot: Ctx = { ...ctx, role: 'admin', actorLabel: 'Auto draw', playerId: null }
  let started = 0
  for (let round = 0; round < 8; round++) {
    const free = await rows<{ id: string }>(ctx.db, `SELECT sc.id FROM session_courts sc WHERE sc.session_id = ? AND sc.available = 1
      AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.session_court_id = sc.id AND m.status IN ('assigned', 'in_progress')) ORDER BY sc.display_order`, s.id)
    if (!free.length) break
    let done = false
    // teams someone drew or picked and did not start yet go on first
    const open = await row<{ id: string }>(ctx.db, "SELECT id FROM match_proposals WHERE session_id = ? AND status = 'open' AND expires_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 1", s.id, ctx.now())
    if (open) {
      for (const c of free) {
        if (await tryIt(() => assignMatch(bot, { proposal_id: open.id, session_court_id: c.id }))) { done = true; break }
      }
    }
    if (!done) {
      for (const c of free) {
        const p = await tryIt(() => generateProposal(bot, { session_id: s.id, session_court_id: c.id }) as Promise<{ id: string }>)
        if (p && await tryIt(() => assignMatch(bot, { proposal_id: p.id, session_court_id: c.id }))) { done = true; break }
      }
    }
    if (!done) break
    started++
  }
  return started
}

/** Club rule answers (not enough players, court busy, someone left) mean "not now"; anything else is a real error. */
async function tryIt<T>(f: () => Promise<T>): Promise<T | null> {
  try { return await f() } catch (e) { if (e instanceof PHError) return null; throw e }
}
