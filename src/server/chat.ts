/**
 * Club chat. Everyone signed in to the club can read and write: players, scorers and admins.
 * Messages are kept apart from the club's write counter, so a chat line never reloads the courts.
 *   GET  /api/chat?before=   -> newest 60 messages (older with before=)
 *   GET  /api/chat?after=    -> only messages newer than after, for the fast poll while the chat is open
 *   POST /api/chat           { body }  -> post
 *   POST /api/chat/delete    { id }    -> the writer or an admin removes a message
 */
import type { Ctx } from './ops'
import { clubSettings } from './ops'
import { err, idArg, newId, row, rows, st } from './util'

export const CHAT_LIMITS = { maxLength: 500, perMinute: 30, page: 60 }
const RANK = { player: 0, scorer: 1, admin: 2, owner: 3 } as const

async function chatOn(ctx: Ctx) {
  const c = await row<{ settings: string }>(ctx.db, 'SELECT settings FROM clubs WHERE id = ?', ctx.clubId)
  if (!c) throw err('PH_NOT_FOUND', 'Club not found.')
  if (!clubSettings(c).chat_on) throw err('PH_FORBIDDEN', 'The club turned its chat off.')
}

export async function chatList(ctx: Ctx, before?: number, after?: number) {
  await chatOn(ctx)
  if (after) {
    const list = await rows<Record<string, unknown>>(ctx.db, `SELECT c.id, c.player_id, c.author, c.role, c.body, c.created_at, c.actor = ? AS mine, ph.photo_key
        FROM chat_messages c LEFT JOIN club_members cm ON cm.club_id = c.club_id AND cm.player_id = c.player_id AND cm.status = 'approved'
        LEFT JOIN member_photos ph ON ph.member_id = cm.member_id
        WHERE c.club_id = ? AND c.deleted_at IS NULL AND c.created_at >= ? ORDER BY c.created_at LIMIT 100`, ctx.actor, ctx.clubId, after)
    return { messages: list.map(m => ({ ...m, mine: !!m.mine })), can_moderate: RANK[ctx.role] >= RANK.admin, mark: await chatMark(ctx) }
  }
  const list = await rows<Record<string, unknown>>(ctx.db, `SELECT c.id, c.player_id, c.author, c.role, c.body, c.created_at, c.actor = ? AS mine, ph.photo_key
      FROM chat_messages c LEFT JOIN club_members cm ON cm.club_id = c.club_id AND cm.player_id = c.player_id AND cm.status = 'approved'
      LEFT JOIN member_photos ph ON ph.member_id = cm.member_id
      WHERE c.club_id = ? AND c.deleted_at IS NULL ${before ? 'AND c.created_at < ?' : ''} ORDER BY c.created_at DESC LIMIT ${CHAT_LIMITS.page}`,
    ctx.actor, ctx.clubId, ...(before ? [before] : []))
  return { messages: list.reverse().map(m => ({ ...m, mine: !!m.mine })), can_moderate: RANK[ctx.role] >= RANK.admin, mark: before ? undefined : await chatMark(ctx) }
}

export async function chatPost(ctx: Ctx, a: Record<string, unknown>) {
  await chatOn(ctx)
  const body = typeof a.body === 'string' ? a.body.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : ''
  if (!body) throw err('PH_INVALID', 'Write a message first.')
  if (body.length > CHAT_LIMITS.maxLength) throw err('PH_INVALID', `Keep it under ${CHAT_LIMITS.maxLength} letters.`)
  const now = ctx.now()
  const recent = await row<{ n: number }>(ctx.db, 'SELECT count(*) n FROM chat_messages WHERE club_id = ? AND actor = ? AND created_at > ?', ctx.clubId, ctx.actor, now - 60_000)
  if ((recent?.n ?? 0) >= CHAT_LIMITS.perMinute) throw err('PH_LIMIT', 'You are sending very fast. Wait a moment and try again.')
  let author = ctx.actorLabel, player: string | null = ctx.playerId ?? null
  if (player) author = (await row<{ display_name: string }>(ctx.db, 'SELECT display_name FROM players WHERE id = ?', player))?.display_name ?? author
  const id = newId()
  await ctx.db.batch([st(ctx.db, 'INSERT INTO chat_messages (id, club_id, actor, player_id, author, role, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, ctx.clubId, ctx.actor, player, author, ctx.role, body, now)])
  return { id, player_id: player, author, role: ctx.role, body, created_at: now, mine: true }
}

export async function chatDelete(ctx: Ctx, a: Record<string, unknown>) {
  const id = idArg(a.id, 'Message')
  const m = await row<{ actor: string; author: string; body: string }>(ctx.db, 'SELECT actor, author, body FROM chat_messages WHERE id = ? AND club_id = ? AND deleted_at IS NULL', id, ctx.clubId)
  if (!m) throw err('PH_NOT_FOUND', 'That message is already gone.')
  const own = m.actor === ctx.actor
  if (!own && RANK[ctx.role] < RANK.admin) throw err('PH_FORBIDDEN', 'Only the writer or an admin can remove a message.')
  const now = ctx.now()
  await ctx.db.batch([
    st(ctx.db, 'UPDATE chat_messages SET deleted_at = ?, deleted_by = ? WHERE id = ?', now, ctx.actorLabel, id),
    ...(own ? [] : [st(ctx.db, 'INSERT INTO audit_log (club_id, actor, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)', ctx.clubId, ctx.actorLabel, 'chat.remove', id, JSON.stringify({ author: m.author, body: m.body.slice(0, 120) }), now)]),
  ])
  return { id }
}

/** A cheap marker that changes when the chat changes, for the sync poll. */
export async function chatMark(ctx: Ctx) {
  const r = await row<{ t: number | null; d: number | null }>(ctx.db, 'SELECT max(created_at) t, max(deleted_at) d FROM chat_messages WHERE club_id = ?', ctx.clubId)
  return Math.max(r?.t ?? 0, r?.d ?? 0)
}
