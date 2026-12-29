/**
 * Linking a player the club added by hand to someone's app account.
 * The owner never links an account on a name alone: an account that already asked to join is linked at once,
 * and any other account gets an "Is this you?" request that it answers on its own page.
 */
import type { Stmt } from './db'
import { accountLeaves, approveStmts, audit, mutate, requireRole, type Ctx, type MemberRow } from './ops'
import { nameMatch } from '../domain/names'
import { bool, err, idArg, newId, row, rows, st } from './util'

interface LinkState { id: string; status: string; player_id: string | null; invited_at: number | null }
const linkFor = (ctx: Ctx, memberId: string) => row<LinkState>(ctx.db,
  'SELECT id, status, player_id, invited_at FROM club_members WHERE club_id = ? AND member_id = ?', ctx.clubId, memberId)

async function unlinkedPlayer(ctx: Ctx, id: string) {
  const p = await row<{ id: string; display_name: string; member_id: string | null; archived_at: number | null }>(ctx.db,
    'SELECT id, display_name, member_id, archived_at FROM players WHERE id = ? AND club_id = ?', id, ctx.clubId)
  if (!p) throw err('PH_NOT_FOUND', 'Player not found.')
  return p
}

/** App accounts that could be this player: names that match, or the exact username the owner typed. */
export async function accountMatches(ctx: Ctx, playerId: string, username: string | null) {
  requireRole(ctx, 'admin')
  const p = await unlinkedPlayer(ctx, idArg(playerId, 'Player'))
  const u = username?.trim().replace(/^@/, '').toLowerCase() ?? ''
  const all = await rows<{ id: string; username: string; display_name: string; area: string | null; photo_key: string | null; status: string | null; link_player: string | null; invited_at: number | null; linked_name: string | null }>(ctx.db,
    `SELECT m.id, m.username, m.display_name, m.area, ph.photo_key, cm.status, cm.player_id AS link_player, cm.invited_at, lp.display_name AS linked_name
       FROM members m LEFT JOIN member_photos ph ON ph.member_id = m.id
       LEFT JOIN club_members cm ON cm.member_id = m.id AND cm.club_id = ?
       LEFT JOIN players lp ON lp.id = cm.player_id AND lp.member_id = m.id
      LIMIT 20000`, ctx.clubId)
  const hits = all.map(m => ({ ...m, score: u && m.username.toLowerCase() === u ? 3 : nameMatch(p.display_name, m.display_name) }))
    .filter(m => m.score > 0).sort((a, b) => b.score - a.score || a.display_name.localeCompare(b.display_name)).slice(0, 6)
  return {
    player: { id: p.id, display_name: p.display_name, linked: !!p.member_id },
    accounts: hits.map(m => ({
      id: m.id, username: m.username, display_name: m.display_name, area: m.area, photo_key: m.photo_key, exact: m.score >= 2,
      // where this account stands with the club now
      state: m.linked_name && m.status === 'approved' ? 'linked' : m.status === 'pending' && !m.invited_at ? 'asked' : m.status === 'pending' && m.invited_at ? 'invited' : 'none',
      linked_to: m.linked_name && m.status === 'approved' ? m.linked_name : null,
    })),
  }
}

/** Links at once when the account already asked to join; otherwise sends it an "Is this you?" request. */
export async function linkAccount(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const playerId = idArg(a.player_id, 'Player'), memberId = idArg(a.member_id, 'Account')
  return mutate(ctx, 'linkAccount', null, async club => {
    const p = await unlinkedPlayer(ctx, playerId)
    if (p.archived_at) throw err('PH_CONFLICT', `${p.display_name} is archived. Restore them first.`)
    if (p.member_id) throw err('PH_CONFLICT', `${p.display_name} is already linked to an app account.`)
    const m = await row<MemberRow & { id: string }>(ctx.db, 'SELECT id, display_name, gender, coalesce(play_level, level) AS level FROM members WHERE id = ?', memberId)
    if (!m) throw err('PH_NOT_FOUND', 'That app account was not found.')
    const link = await linkFor(ctx, m.id)
    if (link?.status === 'approved' && link.player_id) {
      const own = await row<{ display_name: string; member_id: string | null }>(ctx.db, 'SELECT display_name, member_id FROM players WHERE id = ?', link.player_id)
      if (own?.member_id === m.id) throw err('PH_CONFLICT', `${m.display_name}'s account is already linked to ${own.display_name} in this club.`)
    }
    const now = ctx.now()
    // they asked to join this club themselves, so the owner can say which player they are
    if (link?.status === 'pending' && !link.invited_at) {
      const ap = await approveStmts(ctx, club, m, link.id, p.id)
      return { stmts: [...ap.stmts, audit(ctx, 'member.link', link.id, { name: m.display_name, player: p.display_name })], result: { status: 'linked' as string } }
    }
    const linkId = link?.id ?? newId()
    const stmts: Stmt[] = [
      link ? st(ctx.db, "UPDATE club_members SET status = 'pending', player_id = ?, invited_at = ?, message = NULL, requested_at = ?, decided_at = NULL, decided_by = ? WHERE id = ?", p.id, now, now, ctx.actorLabel, linkId)
        : st(ctx.db, "INSERT INTO club_members (id, club_id, member_id, status, player_id, invited_at, requested_at, decided_by) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)", linkId, club.id, m.id, p.id, now, now, ctx.actorLabel),
      audit(ctx, 'member.link_invite', linkId, { name: m.display_name, player: p.display_name }),
    ]
    return { stmts, result: { status: 'invited' as string } }
  })
}

/** Unlinks a player from its account (the account leaves the club; the player and games stay), or takes back a request. */
export async function unlinkAccount(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const playerId = idArg(a.player_id, 'Player')
  return mutate(ctx, 'unlinkAccount', null, async club => {
    const p = await unlinkedPlayer(ctx, playerId)
    if (!p.member_id) {
      const inv = await row<{ id: string }>(ctx.db, "SELECT id FROM club_members WHERE club_id = ? AND player_id = ? AND status = 'pending' AND invited_at IS NOT NULL", club.id, p.id)
      if (!inv) throw err('PH_CONFLICT', `${p.display_name} is not linked to an app account.`)
      return { stmts: [st(ctx.db, "UPDATE club_members SET status = 'declined', invited_at = NULL, decided_at = ?, decided_by = ? WHERE id = ?", ctx.now(), ctx.actorLabel, inv.id),
        audit(ctx, 'member.link_cancel', inv.id, { player: p.display_name })], result: { status: 'cancelled' as string } }
    }
    const now = ctx.now()
    return { stmts: [...await accountLeaves(ctx, club.id, p.id),
      st(ctx.db, 'UPDATE club_members SET player_id = NULL WHERE club_id = ? AND player_id = ?', club.id, p.id),
      st(ctx.db, 'UPDATE players SET member_id = NULL, updated_at = ? WHERE id = ?', now, p.id),
      audit(ctx, 'member.unlink', p.id, { player: p.display_name })], result: { status: 'unlinked' as string } }
  })
}

/** The account's answer to "Is this you?". */
export async function answerLinkInvite(ctx: Ctx, m: MemberRow & { id: string }, a: Record<string, unknown>) {
  const accept = bool(a.accept, 'Answer')
  return mutate(ctx, 'answerLinkInvite', null, async club => {
    const link = await linkFor(ctx, m.id)
    if (!link || link.status !== 'pending' || !link.invited_at || !link.player_id) throw err('PH_NOT_FOUND', 'This request is no longer open.')
    if (!accept) return { stmts: [st(ctx.db, "UPDATE club_members SET status = 'declined', invited_at = NULL, decided_at = ? WHERE id = ?", ctx.now(), link.id),
      audit(ctx, 'member.link_decline', link.id, { name: m.display_name })], result: { status: 'declined' as string } }
    const ap = await approveStmts(ctx, club, m, link.id, link.player_id)
    return { stmts: [...ap.stmts, st(ctx.db, 'UPDATE club_members SET invited_at = NULL WHERE id = ?', link.id), audit(ctx, 'member.link_accept', link.id, { name: m.display_name })], result: { status: 'linked' as string } }
  })
}

export const LINK_OPS = { linkAccount, unlinkAccount }
