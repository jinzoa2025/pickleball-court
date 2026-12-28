/**
 * Site admin: every club and every player account, for the site owner only.
 * Signed in with the owner's own player account (see SITE_ADMINS), not a club code.
 *
 *   GET  /api/site                                  -> all clubs and accounts with counts
 *   POST /api/site/clubs                            { name, slug }            -> new club and its owner code
 *   POST /api/site/clubs/:id                        { name, slug, area, about, listed }
 *   POST /api/site/clubs/:id/delete                 { confirm: slug }         -> removes the club and all its games
 *   POST /api/site/clubs/:id/enter                                            -> owner sign-in to that club
 *   POST /api/site/members                          { username, display_name, password }
 *   POST /api/site/members/:id                      { username, display_name, password? }
 *   POST /api/site/members/:id/delete               { confirm: username }
 */
import type { DB } from './db'
import { createClub, syncMemberToClubs } from './ops'
import { clubSignIn, deleteMember, displayName, hashPassword, password, signedIn, username } from './members'
import { RESERVED_SLUGS, SITE_ADMINS, err, newAccessCode, newId, normalizeCode, optStr, row, rows, sha256, st, str } from './util'

type ReadBody = (limit?: number) => Promise<Record<string, unknown>>
const SITE_CODE_LABEL = 'Site admin'

/** Club rows go child first, so nothing points at a row that is gone. */
const CLUB_TABLES = ['rating_snapshots', 'score_events', 'match_players', 'matches', 'match_proposals', 'queue_entries', 'attendance_events', 'session_rsvps', 'event_signups', 'game_events',
  'rating_history', 'session_courts', 'sessions', 'courts', 'auth_sessions', 'club_members', 'players', 'access_codes', 'operation_receipts', 'audit_log']

export async function handleSite(req: Request, db: DB, path: string, now: number, readBody: ReadBody) {
  const me = await signedIn(req, db, now, true)
  if (!SITE_ADMINS.has(me.id)) throw err('PH_FORBIDDEN', 'Only the site owner can open this page.')
  const POST = req.method === 'POST'

  if (req.method === 'GET' && path === '/api/site') {
    const clubs = await rows(db, `SELECT c.id, c.name, c.slug, c.area, c.about, c.listed, c.created_at,
        (SELECT count(*) FROM players p WHERE p.club_id = c.id AND p.archived_at IS NULL) AS players,
        (SELECT count(*) FROM club_members cm WHERE cm.club_id = c.id AND cm.status = 'approved') AS accounts,
        (SELECT count(*) FROM club_members cm WHERE cm.club_id = c.id AND cm.status = 'pending') AS pending,
        (SELECT count(*) FROM matches m WHERE m.club_id = c.id AND m.status = 'completed') AS games,
        (SELECT title FROM sessions s WHERE s.club_id = c.id AND s.state = 'active' LIMIT 1) AS live_title,
        (SELECT max(created_at) FROM audit_log a WHERE a.club_id = c.id) AS last_active
      FROM clubs c ORDER BY c.name COLLATE NOCASE`)
    const members = await rows<{ id: string }>(db, `SELECT m.id, m.username, m.display_name, m.area, m.created_at, ph.photo_key,
        (SELECT max(created_at) FROM member_sessions s WHERE s.member_id = m.id) AS last_signin
      FROM members m LEFT JOIN member_photos ph ON ph.member_id = m.id ORDER BY m.display_name COLLATE NOCASE, m.username`)
    const links = await rows<{ member_id: string }>(db, `SELECT cm.member_id, cm.club_id, cm.status, c.name, c.slug FROM club_members cm JOIN clubs c ON c.id = cm.club_id
      WHERE cm.status IN ('approved', 'pending') ORDER BY c.name`)
    return { data: { clubs, members: members.map(m => ({ ...m, me: m.id === me.id, site_admin: SITE_ADMINS.has(m.id), clubs: links.filter(l => l.member_id === m.id) })) } }
  }

  if (POST && path === '/api/site/clubs') {
    const a = await readBody()
    const slug = typeof a.slug === 'string' ? a.slug.trim().toLowerCase() : ''
    if (RESERVED_SLUGS.has(slug)) throw err('PH_CONFLICT', 'That club link is taken. Pick another.')
    const made = await createClub(db, now, { name: a.name, slug, timezone: 'Asia/Manila', owner_label: 'Owner' })
    return { data: made, status: 201 }
  }

  const c = /^\/api\/site\/clubs\/([a-f0-9]{32})(?:\/(delete|enter))?$/.exec(path)
  if (POST && c) {
    const club = await row<{ id: string; name: string; slug: string }>(db, 'SELECT id, name, slug FROM clubs WHERE id = ?', c[1])
    if (!club) throw err('PH_NOT_FOUND', 'Club not found.')
    if (c[2] === 'enter') {
      // A club sign-in always comes from a code. The site owner gets one owner code per club, which is never shown.
      let code = await row<{ id: string }>(db, 'SELECT id FROM access_codes WHERE club_id = ? AND label = ? AND role = ? AND revoked_at IS NULL', club.id, SITE_CODE_LABEL, 'owner')
      if (!code) {
        code = { id: newId() }
        await db.batch([st(db, 'INSERT INTO access_codes (id, club_id, label, role, code_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)', code.id, club.id, SITE_CODE_LABEL, 'owner', await sha256(normalizeCode(newAccessCode())), now),
          st(db, 'INSERT INTO audit_log (club_id, actor, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)', club.id, SITE_CODE_LABEL, 'site.enter', club.id, '{}', now)])
      }
      return { data: await clubSignIn(db, club, code.id, SITE_CODE_LABEL, now, 'owner') }
    }
    const a = await readBody()
    if (c[2] === 'delete') {
      if (typeof a.confirm !== 'string' || a.confirm.trim().toLowerCase() !== club.slug) throw err('PH_INVALID', `Type the club link "${club.slug}" to delete this club.`)
      await db.batch([...CLUB_TABLES.map(t => st(db, `DELETE FROM ${t} WHERE club_id = ?`, club.id)), st(db, 'DELETE FROM clubs WHERE id = ?', club.id)])
      return { data: { deleted: club.id } }
    }
    const name = a.name === undefined ? club.name : str(a.name, 'Club name', 2, 80)
    const slug = a.slug === undefined ? club.slug : (typeof a.slug === 'string' ? a.slug.trim().toLowerCase() : '')
    if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)) throw err('PH_INVALID', 'Club link must be 3 to 48 lowercase letters, digits or dashes.')
    if (slug !== club.slug && (RESERVED_SLUGS.has(slug) || await row(db, 'SELECT 1 FROM clubs WHERE slug = ?', slug))) throw err('PH_CONFLICT', 'That club link is taken. Pick another.')
    const sets: string[] = ['name = ?', 'slug = ?'], vals: unknown[] = [name, slug]
    if (a.area !== undefined) { sets.push('area = ?'); vals.push(optStr(a.area, 'Area', 80)) }
    if (a.about !== undefined) { sets.push('about = ?'); vals.push(optStr(a.about, 'About', 400)) }
    if (a.listed !== undefined) { sets.push('listed = ?'); vals.push(a.listed === true ? 1 : 0) }
    await db.batch([st(db, `UPDATE clubs SET ${sets.join(', ')}, write_seq = write_seq + 1 WHERE id = ?`, ...vals, club.id),
      st(db, 'INSERT INTO audit_log (club_id, actor, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)', club.id, SITE_CODE_LABEL, 'site.club.update', club.id, JSON.stringify({ name, slug }), now)])
    return { data: { id: club.id, name, slug } }
  }

  if (POST && path === '/api/site/members') {
    const a = await readBody()
    const u = username(a.username), pw = password(a.password), name = displayName(a.display_name ?? a.username)
    if (await row(db, 'SELECT 1 FROM members WHERE username = ?', u)) throw err('PH_CONFLICT', 'That username is taken.')
    const { hash, salt } = await hashPassword(pw)
    const id = newId()
    await db.batch([st(db, "INSERT INTO members (id, username, display_name, pass_hash, pass_salt, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'beginner', ?, ?)", id, u, name, hash, salt, now, now)])
    return { data: { id, username: u, display_name: name }, status: 201 }
  }

  const m = /^\/api\/site\/members\/([a-f0-9]{32})(?:\/(delete))?$/.exec(path)
  if (POST && m) {
    const who = await row<{ id: string; username: string; display_name: string; gender: string; level: string }>(db, 'SELECT id, username, display_name, gender, coalesce(play_level, level) AS level FROM members WHERE id = ?', m[1])
    if (!who) throw err('PH_NOT_FOUND', 'Account not found.')
    const a = await readBody()
    if (m[2] === 'delete') {
      if (SITE_ADMINS.has(who.id)) throw err('PH_FORBIDDEN', 'The site owner account cannot be deleted here.')
      if (typeof a.confirm !== 'string' || a.confirm.trim().toLowerCase() !== who.username) throw err('PH_INVALID', `Type the username "${who.username}" to delete this account.`)
      await deleteMember(db, who.id, now)
      return { data: { deleted: who.id } }
    }
    const u = a.username === undefined ? who.username : username(a.username)
    if (u !== who.username && await row(db, 'SELECT 1 FROM members WHERE username = ?', u)) throw err('PH_CONFLICT', 'That username is taken.')
    const name = a.display_name === undefined ? who.display_name : displayName(a.display_name)
    const stmts = [st(db, 'UPDATE members SET username = ?, display_name = ?, updated_at = ? WHERE id = ?', u, name, now, who.id)]
    if (typeof a.password === 'string' && a.password) {
      const { hash, salt } = await hashPassword(password(a.password, 'New password'))
      // a new password signs the account out everywhere
      stmts.push(st(db, 'UPDATE members SET pass_hash = ?, pass_salt = ? WHERE id = ?', hash, salt, who.id))
      if (who.id !== me.id) stmts.push(st(db, 'DELETE FROM member_sessions WHERE member_id = ?', who.id))
    }
    await db.batch(stmts)
    if (name !== who.display_name) await syncMemberToClubs(db, { id: who.id, display_name: name, gender: who.gender, level: who.level }, now)
    return { data: { id: who.id, username: u, display_name: name } }
  }
  throw err('PH_NOT_FOUND', 'Unknown API route.')
}
