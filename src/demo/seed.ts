/**
 * Builds the on-device demo club: a roster, four past open-play nights with finished games,
 * and tonight's live session with two games on court and players waiting.
 * It goes through the same club actions as the real server, so every rule (queue, Elo, audit) holds.
 */
import type { DB } from '@/server/db'
import { OPS, createClub, type Ctx } from '@/server/ops'
import { row, rows } from '@/server/util'
import { expectedScore } from '@/domain/elo'
import { mulberry32 } from '@/domain/rng'
import { TOURNAMENT_OPS } from '@/server/tournaments'
import { resolve, type TData } from '@/domain/tournament'

const ROSTER: [string, 'male' | 'female', number][] = [
  ['Marco Reyes', 'male', 1640], ['Bea Santos', 'female', 1580], ['Jun Navarro', 'male', 1510], ['Ivy Cruz', 'female', 1470],
  ['Paolo Lim', 'male', 1450], ['Tina Ramos', 'female', 1420], ['Leo Garcia', 'male', 1400], ['Mia Torres', 'female', 1390],
  ['Rico Mendoza', 'male', 1360], ['Ana Villanueva', 'female', 1340], ['Carlo Dizon', 'male', 1320], ['Joy Aquino', 'female', 1300],
  ['Nico Flores', 'male', 1280], ['Lara Bautista', 'female', 1250], ['Ben Castillo', 'male', 1220], ['Gwen Ocampo', 'female', 1200],
]
const MIN = 60_000, DAY = 864e5

export async function seedDemo(db: DB, realNow = Date.now(), timezone = 'Asia/Manila'): Promise<{ ownerCode: string }> {
  const rnd = mulberry32(20261211)
  let clock = realNow - 29 * DAY
  const club = await createClub(db, clock, { name: 'Sunset Smash Club', slug: 'demo-club', timezone, owner_label: 'You (demo)' })
  const code = await row<{ id: string }>(db, 'SELECT id FROM access_codes WHERE club_id = ?', club.club_id)
  const ctx: Ctx = { db, clubId: club.club_id, role: 'owner', actor: code!.id, actorLabel: 'You (demo)', now: () => clock }
  await OPS.updateClub(ctx, { public_visibility: true })

  const ids: string[] = []
  for (const [display_name, gender, rating] of ROSTER) ids.push((await OPS.registerPlayer(ctx, { display_name, gender, rating }) as { id: string }).id)
  const skill = new Map(ids.map((id, i) => [id, ROSTER[i][2]]))

  const playNight = async (title: string, start: number, present: string[], games: number, courtCount: number, liveAtEnd: number) => {
    clock = start
    const { id: sid } = await OPS.createSession(ctx, { title, court_count: courtCount, mode: 'balanced', format: 'open', ranked: true, target: 11 }) as { id: string }
    for (const pid of present) { clock += 20_000; await OPS.checkIn(ctx, { session_id: sid, player_id: pid }) }
    const courts = (await rows<{ id: string }>(db, 'SELECT id FROM session_courts WHERE session_id = ? ORDER BY display_order', sid)).map(c => c.id)
    const live = new Map<string, { id: string; a: string[]; b: string[]; ends: number }>()
    let played = 0
    const fill = async () => {
      for (const sc of courts) {
        if (live.has(sc) || played + live.size >= games + liveAtEnd) continue
        let p: { id: string; team_a: string[]; team_b: string[] }
        try { p = await OPS.generateProposal(ctx, { session_id: sid }) as typeof p } catch { return }
        const m = await OPS.assignMatch(ctx, { proposal_id: p.id, session_court_id: sc }) as { id: string }
        live.set(sc, { id: m.id, a: p.team_a, b: p.team_b, ends: clock + (11 + Math.floor(rnd() * 8)) * MIN })
      }
    }
    await fill()
    while (played < games) {
      const [sc, m] = [...live].sort((x, y) => x[1].ends - y[1].ends)[0]
      clock = m.ends
      const avg = (t: string[]) => t.reduce((s, x) => s + skill.get(x)!, 0) / 2
      const aWins = rnd() < expectedScore(avg(m.a), avg(m.b))
      const lose = 3 + Math.floor(rnd() * 8), win = lose >= 10 ? lose + 2 : 11
      // Past points are written straight to the row; live games below use the normal point-by-point action.
      await db.prepare("UPDATE matches SET score_a = ?, score_b = ?, status = 'in_progress', started_at = assigned_at WHERE id = ?").bind(aWins ? win : lose, aWins ? lose : win, m.id).run()
      const v = await row<{ version: number }>(db, 'SELECT version FROM matches WHERE id = ?', m.id)
      await OPS.finalizeMatch(ctx, { match_id: m.id, expected_version: v!.version })
      live.delete(sc); played++
      clock += MIN
      await fill()
    }
    return { sid, live }
  }

  const evening = (daysAgo: number) => {
    const d = new Date(realNow - daysAgo * DAY); d.setHours(18, 30, 0, 0); return d.getTime()
  }
  const pick = (n: number) => [...ids].sort(() => rnd() - 0.5).slice(0, n)
  for (const [i, ago] of [28, 21, 14, 7].entries()) {
    const { sid } = await playNight(`Thursday open play #${i + 1}`, evening(ago), pick(13 + (i % 3)), 15 + i, 3, 0)
    clock += 5 * MIN
    await OPS.closeSession(ctx, { session_id: sid })
  }

  // Tonight: started 70 minutes ago, a few games done, two live with points on the board.
  const { sid, live } = await playNight('Thursday open play', realNow - 70 * MIN, pick(12), 4, 2, 2)
  for (const m of live.values()) {
    for (let i = 0; i < 9; i++) {
      const cur = await row<{ version: number; score_a: number; score_b: number }>(db, 'SELECT version, score_a, score_b FROM matches WHERE id = ?', m.id)
      if (Math.max(cur!.score_a, cur!.score_b) >= 8) break
      clock = Math.min(realNow - 30_000, clock + 40_000)
      await OPS.recordScore(ctx, { match_id: m.id, team: rnd() < 0.5 ? 'A' : 'B', delta: 1, expected_version: cur!.version })
    }
  }
  clock = realNow - 20_000
  void sid
  await seedTournament(ctx, rnd, () => clock, (t: number) => { clock = t }, realNow)
  return { ownerCode: club.owner_code }
}

/** A women's doubles tournament: two groups played, the bracket half way, one semifinal on court. */
async function seedTournament(ctx: Ctx, rnd: () => number, _now: () => number, setClock: (t: number) => void, realNow: number) {
  const pairs = ['Bea and Ivy', 'Tina and Mia', 'Ana and Joy', 'Lara and Gwen', 'Rose and Cora', 'Nina and Faye', 'Elle and Kim', 'Dina and Pia', 'Liza and Sam', 'Vida and Rhea']
  setClock(realNow - 3 * 3_600_000)
  const { id } = await TOURNAMENT_OPS.createTournament(ctx, { name: "Women's doubles", format: 'groups_single', groups: 2, advance: 4, target: 11, teams: pairs.map(name => ({ name })) }) as { id: string }
  const get = async () => JSON.parse((await row<{ data: string }>(ctx.db, 'SELECT data FROM tournaments WHERE id = ?', id))!.data) as TData
  const strength = new Map<string, number>()
  const play = async (limit: number) => {
    for (let n = 0; n < limit; n++) {
      const d = await get()
      if (!strength.size) d.teams.forEach((t, i) => strength.set(t.id, 10 - i + rnd() * 4))
      const r = resolve(d)
      const m = d.matches.find(x => r.get(x.id)!.status === 'ready')
      if (!m) return
      const x = r.get(m.id)!
      const aWins = rnd() * (strength.get(x.a!)! + strength.get(x.b!)!) < strength.get(x.a!)!
      const lose = 2 + Math.floor(rnd() * 8)
      setClock(realNow - 3 * 3_600_000 + n * 6 * 60_000)
      await TOURNAMENT_OPS.tournamentScore(ctx, { id, match_id: m.id, score_a: aWins ? 11 : lose, score_b: aWins ? lose : 11 })
    }
  }
  await play(100)
  await TOURNAMENT_OPS.tournamentKnockout(ctx, { id })
  await play(5)
  const d = await get(), r = resolve(d)
  const next = d.matches.find(x => r.get(x.id)!.status === 'ready')
  setClock(realNow - 5 * 60_000)
  if (next) await TOURNAMENT_OPS.tournamentPlaying(ctx, { id, match_id: next.id, on: true, court: 'Court 1' })
}
