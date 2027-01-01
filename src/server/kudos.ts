/**
 * Kudos: anyone signed in to a club taps what another player does well (Serve, Fair play...).
 *   GET  /api/kudos?player=           -> counts for that player, and what I gave them today
 *   POST /api/kudos { player_id, tag, on, match_id? } -> give or take back today's kudo, same answer
 * Kudos do not touch the club's change counter, so giving one makes no other phone reload the club.
 */
import { KUDO_BY_KEY, clubDay } from '../domain/kudos'
import type { Ctx } from './ops'
import { bool, err, idArg, row, rows } from './util'

/** Most kudos one person can give in a club in a day, so a stuck finger or a prank stays small. */
export const KUDOS_PER_DAY = 80

const giverOf = (ctx: Ctx) => (ctx.playerId ? ctx.playerId : `c:${ctx.actor}`)

async function target(ctx: Ctx, playerId: unknown) {
  const id = idArg(playerId, 'Player')
  const p = await row<{ id: string; display_name: string }>(ctx.db, 'SELECT id, display_name FROM players WHERE id = ? AND club_id = ?', id, ctx.clubId)
  if (!p) throw err('PH_NOT_FOUND', 'Player not found.')
  const club = await row<{ timezone: string }>(ctx.db, 'SELECT timezone FROM clubs WHERE id = ?', ctx.clubId)
  return { id, day: clubDay(ctx.now(), club?.timezone ?? 'Asia/Manila') }
}

async function view(ctx: Ctx, id: string, day: string) {
  const [counts, mine] = await Promise.all([
    rows<{ tag: string; n: number }>(ctx.db, 'SELECT tag, count(*) AS n FROM kudos WHERE club_id = ? AND to_player = ? GROUP BY tag', ctx.clubId, id),
    rows<{ tag: string }>(ctx.db, 'SELECT tag FROM kudos WHERE club_id = ? AND to_player = ? AND from_key = ? AND day = ?', ctx.clubId, id, giverOf(ctx), day),
  ])
  const c: Record<string, number> = {}
  for (const x of counts) if (KUDO_BY_KEY.has(x.tag)) c[x.tag] = Number(x.n)
  return { player_id: id, counts: c, total: Object.values(c).reduce((a, b) => a + b, 0), mine_today: mine.map(x => x.tag).filter(t => KUDO_BY_KEY.has(t)), can_give: ctx.playerId !== id }
}

export async function kudosGet(ctx: Ctx, playerId: unknown) {
  const t = await target(ctx, playerId)
  return view(ctx, t.id, t.day)
}

export async function kudosGive(ctx: Ctx, a: Record<string, unknown>) {
  const t = await target(ctx, a.player_id)
  const tag = typeof a.tag === 'string' ? a.tag : ''
  if (!KUDO_BY_KEY.has(tag)) throw err('PH_INVALID', 'Pick a kudo from the list.')
  const on = bool(a.on, 'on')
  if (ctx.playerId === t.id) throw err('PH_FORBIDDEN', 'Kudos are for other players. Yours come from them.')
  const from = giverOf(ctx)
  if (on) {
    const used = await row<{ n: number }>(ctx.db, 'SELECT count(*) AS n FROM kudos WHERE club_id = ? AND from_key = ? AND day = ?', ctx.clubId, from, t.day)
    if ((used?.n ?? 0) >= KUDOS_PER_DAY) throw err('PH_LIMIT', 'You have given lots of kudos today. Give more tomorrow.')
    const match = a.match_id == null ? null : idArg(a.match_id, 'Game')
    await ctx.db.prepare('INSERT OR IGNORE INTO kudos (club_id, to_player, from_key, tag, day, match_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(ctx.clubId, t.id, from, tag, t.day, match, ctx.now()).run()
  } else {
    await ctx.db.prepare('DELETE FROM kudos WHERE club_id = ? AND to_player = ? AND from_key = ? AND tag = ? AND day = ?').bind(ctx.clubId, t.id, from, tag, t.day).run()
  }
  return view(ctx, t.id, t.day)
}
