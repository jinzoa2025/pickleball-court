/**
 * Tournament actions and reads. A tournament is one row with its whole draw in a JSON document;
 * the rules live in src/domain/tournament.ts. Changes go through the same one-at-a-time club write loop as everything else.
 */
import {
  T_FORMATS, T_LIMITS, bracketMade, champion, hasBracket, hasGroups, newTournament, phase, resolve, scoreBlock, scoreProblem, setupProblem,
  startKnockout, undoKnockout, type TData, type TFormat, type TTeam,
} from '../domain/tournament'
import type { DB } from './db'
import { audit, mutate, requireRole, type Ctx } from './ops'
import { bool, cleanName, err, idArg, int, newCheckinKey, newId, oneOf, parse, row, rows, st, str } from './util'

interface TRow { id: string; club_id: string; name: string; share_key: string; data: string; created_at: number; updated_at: number }

/** Older databases have no tournaments table until migration 0005 runs. Say so plainly instead of a server error. */
const missing = (e: unknown) => /no such table: tournaments/.test(String((e as Error)?.message ?? e))
async function guard<T>(p: Promise<T>): Promise<T> {
  try { return await p } catch (e) {
    if (missing(e)) throw err('PH_UNAVAILABLE', 'Tournaments are not set up on this server yet.')
    throw e
  }
}

async function getT(ctx: Ctx, id: string): Promise<TRow & { d: TData }> {
  const t = await guard(row<TRow>(ctx.db, 'SELECT * FROM tournaments WHERE id = ? AND club_id = ? AND deleted_at IS NULL', id, ctx.clubId))
  if (!t) throw err('PH_NOT_FOUND', 'That tournament is gone.')
  return { ...t, d: parse<TData>(t.data, null as never) }
}
const save = (ctx: Ctx, t: TRow, d: TData, name = t.name) =>
  st(ctx.db, 'UPDATE tournaments SET data = ?, name = ?, updated_at = ? WHERE id = ?', JSON.stringify(d), name, Math.max(ctx.now(), t.updated_at + 1), t.id)

function teamList(v: unknown, keep: TTeam[] = []): TTeam[] {
  if (!Array.isArray(v)) throw err('PH_INVALID', 'Add the teams.')
  if (v.length > T_LIMITS.teams) throw err('PH_INVALID', `A tournament can have up to ${T_LIMITS.teams} teams.`)
  const known = new Map(keep.map(t => [t.id, t]))
  const used = new Set<string>()
  return v.map((x, i) => {
    const o = (x && typeof x === 'object' ? x : {}) as { id?: unknown; name?: unknown; players?: unknown }
    const name = str(o.name, `Team ${i + 1} name`, 1, T_LIMITS.name)
    let id = typeof o.id === 'string' && known.has(o.id) && !used.has(o.id) ? o.id : ''
    if (!id) { do { id = 't' + newId().slice(0, 8) } while (used.has(id) || known.has(id)) }
    used.add(id)
    const players = Array.isArray(o.players) ? o.players.filter((p): p is string => typeof p === 'string' && /^[a-f0-9]{32}$/.test(p)).slice(0, 2) : []
    return players.length ? { id, name, players } : { id, name }
  })
}

function setupArgs(a: Record<string, unknown>, keep: TTeam[] = []) {
  const format = oneOf(a.format, 'Format', T_FORMATS) as TFormat
  const teams = teamList(a.teams, keep)
  const s = {
    format,
    target: int(a.target ?? 11, 'Games to', 5, 21),
    groups: hasGroups(format) ? int(a.groups ?? 1, 'Groups', 1, T_LIMITS.groups) : 1,
    advance: hasGroups(format) && hasBracket(format) ? int(a.advance ?? 2, 'Teams that go on', 1, T_LIMITS.teams) : 0,
    reset: a.reset === undefined ? true : bool(a.reset, 'Second final'),
    teams,
  }
  const p = setupProblem(s)
  if (p) throw err('PH_INVALID', p)
  return s
}

async function checkPlayers(ctx: Ctx, teams: TTeam[]) {
  const ids = [...new Set(teams.flatMap(t => t.players ?? []))]
  if (!ids.length) return teams
  const ok = new Set((await rows<{ id: string }>(ctx.db, `SELECT id FROM players WHERE club_id = ? AND id IN (${ids.map(() => '?').join(',')})`, ctx.clubId, ...ids)).map(r => r.id))
  return teams.map(t => {
    const players = (t.players ?? []).filter(p => ok.has(p))
    const { players: _p, ...rest } = t
    return players.length ? { ...rest, players } : rest
  })
}

export async function createTournament(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const name = str(a.name, 'Tournament name', 1, 80)
  const s = setupArgs(a)
  const teams = await checkPlayers(ctx, s.teams)
  return mutate(ctx, 'createTournament', null, async club => {
    const n = await guard(row<{ n: number }>(ctx.db, 'SELECT count(*) AS n FROM tournaments WHERE club_id = ? AND deleted_at IS NULL', club.id))
    if ((n?.n ?? 0) >= 200) throw err('PH_LIMIT', 'This club has a lot of tournaments. Delete some old ones first.')
    const id = newId(), now = ctx.now()
    const d = newTournament({ ...s, teams })
    return {
      stmts: [st(ctx.db, 'INSERT INTO tournaments (id, club_id, name, share_key, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, club.id, name, newCheckinKey(), JSON.stringify(d), now, now),
        audit(ctx, 'tournament.create', id, { name, format: s.format, teams: teams.length })],
      result: { id },
    }
  })
}

/** Change the name, the points a game goes to and team names at any time. The draw itself can change only before any score is in. */
export async function editTournament(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Tournament')
  return mutate(ctx, 'editTournament', null, async () => {
    const t = await getT(ctx, id)
    const name = a.name === undefined ? t.name : str(a.name, 'Tournament name', 1, 80)
    let d: TData = { ...t.d }
    if (a.target !== undefined) d.target = int(a.target, 'Games to', 5, 21)
    if (a.format !== undefined || a.groups !== undefined || a.advance !== undefined || a.reset !== undefined || (Array.isArray(a.teams) && a.teams.length !== d.teams.length) || a.redraw === true) {
      if (d.matches.some(m => m.score)) throw err('PH_CONFLICT', 'Scores are in, so the draw cannot change now. You can still change names.')
      const s = setupArgs({ format: d.format, groups: d.groups.length || 1, advance: d.advance, reset: d.reset, target: d.target, teams: d.teams, ...a }, d.teams)
      d = newTournament({ ...s, teams: await checkPlayers(ctx, s.teams) })
    } else if (a.teams !== undefined) {
      // same teams, new names
      const next = teamList(a.teams, d.teams)
      const byId = new Map(next.map(x => [x.id, x.name]))
      d.teams = d.teams.map(x => ({ ...x, name: byId.get(x.id) ?? x.name }))
      const p = setupProblem({ format: d.format, target: d.target, groups: d.groups.length || 1, advance: d.advance, reset: d.reset, teams: d.teams })
      if (p && /name/.test(p)) throw err('PH_INVALID', p)
    }
    return { stmts: [save(ctx, t, d, name), audit(ctx, 'tournament.edit', id, { name })], result: { id } }
  })
}

export async function tournamentScore(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.id, 'Tournament')
  const mid = typeof a.match_id === 'string' && /^[A-Z0-9-]{2,16}$/.test(a.match_id) ? a.match_id : ''
  if (!mid) throw err('PH_INVALID', 'Pick a match.')
  const clear = a.clear === true
  const sa = clear ? 0 : int(a.score_a, 'Score', 0, T_LIMITS.score), sb = clear ? 0 : int(a.score_b, 'Score', 0, T_LIMITS.score)
  if (!clear) { const p = scoreProblem(sa, sb); if (p) throw err('PH_INVALID', p) }
  return mutate(ctx, 'tournamentScore', null, async () => {
    const t = await getT(ctx, id)
    const block = scoreBlock(t.d, mid)
    if (block) throw err('PH_CONFLICT', block)
    const matches = t.d.matches.map(m => m.id === mid ? { ...m, score: clear ? null : [sa, sb] as [number, number], on: clear ? m.on : false } : m)
    const d = { ...t.d, matches }
    const r = resolve(d)
    return { stmts: [save(ctx, t, d), audit(ctx, clear ? 'tournament.score.clear' : 'tournament.score', id, { match: mid, score: clear ? null : [sa, sb] })],
      result: { id, match_id: mid, champion: champion(d, r), phase: phase(d, r) } }
  })
}

/** Mark a match as being played now, on a court if given, so players can see where to go. */
export async function tournamentPlaying(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'scorer')
  const id = idArg(a.id, 'Tournament')
  const mid = typeof a.match_id === 'string' && /^[A-Z0-9-]{2,16}$/.test(a.match_id) ? a.match_id : ''
  if (!mid) throw err('PH_INVALID', 'Pick a match.')
  const on = bool(a.on, 'Playing now')
  const court = typeof a.court === 'string' && cleanName(a.court) ? cleanName(a.court).slice(0, 24) : null
  return mutate(ctx, 'tournamentPlaying', null, async () => {
    const t = await getT(ctx, id)
    const st8 = resolve(t.d).get(mid)
    if (!st8) throw err('PH_NOT_FOUND', 'That match is not in this tournament.')
    if (on && st8.status !== 'ready' && st8.status !== 'live') throw err('PH_CONFLICT', st8.status === 'done' ? 'This match already has a score.' : 'Both teams for this match are not known yet.')
    const d = { ...t.d, matches: t.d.matches.map(m => m.id === mid ? { ...m, on, court: on ? court : null } : m) }
    return { stmts: [save(ctx, t, d)], result: { id, match_id: mid } }
  })
}

/** Start the bracket from the group tables, or take it away again while no bracket game has a score. */
export async function tournamentKnockout(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Tournament'), undo = a.undo === true
  return mutate(ctx, 'tournamentKnockout', null, async () => {
    const t = await getT(ctx, id)
    let d: TData
    if (undo) {
      if (!bracketMade(t.d) || !hasGroups(t.d.format)) throw err('PH_CONFLICT', 'There is no bracket to undo.')
      if (t.d.matches.some(m => m.stage === 'bracket' && m.score)) throw err('PH_CONFLICT', 'Bracket games have scores. Clear them first, latest first.')
      d = undoKnockout(t.d)
    } else {
      if (!hasBracket(t.d.format) || !hasGroups(t.d.format)) throw err('PH_CONFLICT', 'This tournament has no group stage.')
      if (bracketMade(t.d)) throw err('PH_CONFLICT', 'The bracket has already started.')
      if (phase(t.d) !== 'groups_done') throw err('PH_CONFLICT', 'Finish every group game first.')
      d = startKnockout(t.d)
    }
    return { stmts: [save(ctx, t, d), audit(ctx, undo ? 'tournament.bracket.undo' : 'tournament.bracket.start', id, {})], result: { id } }
  })
}

export async function deleteTournament(ctx: Ctx, a: Record<string, unknown>) {
  requireRole(ctx, 'admin')
  const id = idArg(a.id, 'Tournament')
  return mutate(ctx, 'deleteTournament', null, async () => {
    const t = await getT(ctx, id)
    return { stmts: [st(ctx.db, 'UPDATE tournaments SET deleted_at = ?, updated_at = ? WHERE id = ?', ctx.now(), Math.max(ctx.now(), t.updated_at + 1), id), audit(ctx, 'tournament.delete', id, { name: t.name })], result: { id } }
  })
}

export const TOURNAMENT_OPS = { createTournament, editTournament, tournamentScore, tournamentPlaying, tournamentKnockout, deleteTournament } satisfies Record<string, (ctx: Ctx, a: Record<string, unknown>) => Promise<unknown>>

// ---- reads -----------------------------------------------------------------------

export interface TSummary { id: string; name: string; format: TFormat; phase: string; teams: number; champion: string | null; live: number; created_at: number; updated_at: number }
function summary(t: TRow): TSummary {
  const d = parse<TData>(t.data, null as never)
  const r = resolve(d)
  const c = champion(d, r)
  return { id: t.id, name: t.name, format: d.format, phase: phase(d, r), teams: d.teams.length, champion: c ? d.teams.find(x => x.id === c)?.name ?? null : null,
    live: [...r.values()].filter(x => x.status === 'live').length, created_at: t.created_at, updated_at: t.updated_at }
}

export async function tournamentList(ctx: Ctx): Promise<TSummary[]> {
  try {
    const list = await rows<TRow>(ctx.db, 'SELECT * FROM tournaments WHERE club_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100', ctx.clubId)
    return list.map(summary)
  } catch (e) { if (missing(e)) return []; throw e }
}

export async function tournamentGet(ctx: Ctx, id: string) {
  const t = await getT(ctx, idArg(id, 'Tournament'))
  return { id: t.id, name: t.name, share_key: t.share_key, data: t.d, created_at: t.created_at, updated_at: t.updated_at }
}

/** The live view anyone with the link can open, no sign-in. An unchanged tournament costs one tiny read. */
export async function publicTournament(db: DB, key: string, since?: number) {
  const t = await guard(row<TRow & { club_name: string; club_slug: string }>(db,
    'SELECT t.*, c.name AS club_name, c.slug AS club_slug FROM tournaments t JOIN clubs c ON c.id = t.club_id WHERE t.share_key = ? AND t.deleted_at IS NULL', key))
  if (!t) return null
  if (since !== undefined && since === t.updated_at) return { unchanged: true, seq: t.updated_at }
  const d = parse<TData>(t.data, null as never)
  // roster links stay inside the club
  const teams = d.teams.map(({ players: _p, ...x }) => x)
  return { club: { name: t.club_name, slug: t.club_slug }, id: t.id, name: t.name, data: { ...d, teams }, updated_at: t.updated_at, seq: t.updated_at }
}
