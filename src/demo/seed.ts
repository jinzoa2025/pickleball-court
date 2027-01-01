/**
 * Builds the on-device demo club: a roster, four past open-play nights with finished games,
 * and tonight's live session with two games on court and players waiting.
 * It goes through the same club actions as the real server, so every rule (queue, Elo, audit) holds.
 */
import type { DB } from '@/server/db'
import { OPS, createClub, type Ctx } from '@/server/ops'
import { newId, row, rows, st } from '@/server/util'
import { expectedScore } from '@/domain/elo'
import { mulberry32 } from '@/domain/rng'
import { TOURNAMENT_OPS } from '@/server/tournaments'
import { resolve, type TData } from '@/domain/tournament'
import { KUDOS, clubDay } from '@/domain/kudos'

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
  await seedEvent(ctx, (t: number) => { clock = t }, realNow, sid)
  await seedKudos(ctx, rnd, realNow, timezone)
  clock = realNow - 10_000
  return { ownerCode: club.owner_code }
}

/** Kudos players gave each other over the past weeks, so player pages show some. Better players get more skill kudos. */
async function seedKudos(ctx: Ctx, rnd: () => number, realNow: number, timezone: string) {
  const ps = await rows<{ id: string; current_rating: number }>(ctx.db, 'SELECT id, current_rating FROM players WHERE club_id = ? AND archived_at IS NULL ORDER BY current_rating DESC', ctx.clubId)
  const stmts: ReturnType<typeof st>[] = []
  for (const [i, p] of ps.entries()) {
    const givers = ps.filter(x => x.id !== p.id)
    for (const k of KUDOS) {
      const chance = k.kind === 'skill' ? 0.5 - i * 0.02 : 0.25
      if (rnd() > chance) continue
      const n = 1 + Math.floor(rnd() * (k.kind === 'skill' ? 6 - i / 4 : 4))
      for (let j = 0; j < n; j++) {
        const from = givers[Math.floor(rnd() * givers.length)]
        const at = realNow - (1 + Math.floor(rnd() * 27)) * DAY
        stmts.push(st(ctx.db, 'INSERT OR IGNORE INTO kudos (club_id, to_player, from_key, tag, day, created_at) VALUES (?, ?, ?, ?, ?, ?)', ctx.clubId, p.id, from.id, k.key, clubDay(at, timezone), at))
      }
    }
  }
  if (stmts.length) await ctx.db.batch(stmts)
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

/** A paid open play two days out with its sign-up page: confirmed players (some with a +1), a waitlist, and the note in club news.
 *  Three players also signed up for tonight's game, so the check-in list shows on the Play screen. */
async function seedEvent(ctx: Ctx, setClock: (t: number) => void, realNow: number, liveSid: string) {
  const db = ctx.db
  const day = new Date(realNow + 2 * DAY); day.setHours(18, 0, 0, 0)
  setClock(realNow - 26 * 3_600_000)
  const details = [
    'PAY FIRST TO SECURE YOUR SLOT. Pay only when you are on the waitlist.',
    '',
    '3 COURTS',
    '',
    'Pay via GCash: 0917 000 0000 (Sunset Smash)',
    'Send your payment screenshot in our group chat.',
    'Do not pay when the slots are full. Waitlisted players fill in for players who cancel.',
    '',
    'Status',
    'Waitlisted: pending payment',
    'Confirmed: you are playing',
    'Strictly no walk-ins',
    '',
    'No cancellation 1 day before the game. No refund after that, but you may find a replacement from the waitlist.',
    '',
    'Game flow and rules',
    'Race to 11, no deuce (sudden death)',
    'Rock, paper, scissors to start the game',
    'Scoring starts 0-0-2',
    'Warm-up of 1 minute for the first game only',
    '',
    'Have fun, be friendly and enjoy the game!',
  ].join('\n')
  const g = await OPS.scheduleSession(ctx, { title: '3 courts open play', scheduled_at: day.getTime(), planned_end: day.getTime() + 4 * 3_600_000, location: 'Municipal Multi-Purpose Building',
    capacity: 24, court_count: 3, mode: 'balanced', format: 'open', fee: 180, guests_max: 1, details, map_url: null, announce: true }) as { id: string }
  const people: [string, 'male' | 'female', 'confirmed' | 'pending', number, boolean, string | null][] = [
    ['Baron Cruz', 'male', 'confirmed', 0, true, null], ['Prenz Lim', 'male', 'confirmed', 0, true, null], ['Kenneth Uy', 'male', 'confirmed', 0, true, null],
    ['Althea Go', 'female', 'confirmed', 0, true, null], ['Doy Ramos', 'male', 'confirmed', 1, true, 'Paid 360 for me and my brother'], ['Jaya Santos', 'female', 'confirmed', 0, true, null],
    ['Ken Villa', 'male', 'confirmed', 0, true, null], ['Von Reyes', 'male', 'confirmed', 0, false, null], ['Jofel Kho', 'male', 'confirmed', 0, true, null],
    ['Nikka Dee', 'female', 'confirmed', 1, true, null], ['Leuna Tan', 'female', 'confirmed', 0, true, null], ['Rc Bautista', 'male', 'confirmed', 0, true, null],
    ['Rj Mendoza', 'male', 'confirmed', 0, true, null], ['Adamant Sy', 'male', 'confirmed', 0, true, null], ['Audrey Lao', 'female', 'confirmed', 1, true, null],
    ['Kim Ong', 'female', 'confirmed', 0, true, null], ['Raimon Ty', 'male', 'confirmed', 0, false, null],
    ['Alexa Chua', 'female', 'pending', 0, false, 'GCash ref 4471 0923'], ['Mico Lee', 'male', 'pending', 1, false, null], ['Shane Yu', 'female', 'pending', 0, false, 'Will pay tonight'],
  ]
  const stmts: ReturnType<typeof st>[] = []
  let t = realNow - 24 * 3_600_000
  const member = (name: string, gender: string) => {
    const id = newId()
    stmts.push(st(db, "INSERT INTO members (id, username, display_name, pass_hash, pass_salt, gender, level, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x', ?, 'intermediate', ?, ?)",
      id, `demo_${name.toLowerCase().replace(/[^a-z]/g, '')}_${id.slice(0, 4)}`, name, gender, t, t))
    return id
  }
  for (const [name, gender, status, guests, paid, note] of people) {
    t += 37 * 60_000
    const mid = member(name, gender)
    stmts.push(st(db, 'INSERT INTO event_signups (id, session_id, club_id, member_id, guests, guest_names, note, status, paid, created_at, updated_at, decided_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      newId(), g.id, ctx.clubId, mid, guests, JSON.stringify(guests ? [`${name.split(' ')[0]}'s friend`] : []), note, status, paid ? 1 : 0, t, t, status === 'confirmed' ? 'You (demo)' : null))
  }
  // a free game: no payment, players were confirmed as they signed up; it is full, so two wait
  const free = new Date(realNow + 4 * DAY); free.setHours(7, 0, 0, 0)
  const f = await OPS.scheduleSession(ctx, { title: 'Free morning social', scheduled_at: free.getTime(), planned_end: free.getTime() + 3 * 3_600_000, location: 'Sunset courts',
    capacity: 8, court_count: 2, mode: 'pure_random', format: 'open', fee: 0, guests_max: 0, details: 'Free for members and friends. Bring your own paddle and water.', announce: false }) as { id: string }
  for (const [name, gender, status] of [['Rose Tan', 'female', 'confirmed'], ['Nina Cruz', 'female', 'confirmed'], ['Leo Garcia', 'male', 'confirmed'], ['Faye Lim', 'female', 'confirmed'],
    ['Sam Uy', 'male', 'confirmed'], ['Pia Go', 'female', 'confirmed'], ['Rhea Sy', 'female', 'confirmed'], ['Dan Ong', 'male', 'confirmed'], ['Mark Lee', 'male', 'pending'], ['Vida Ty', 'female', 'pending']] as const) {
    t += 11 * 60_000
    const mid = member(name, gender)
    stmts.push(st(db, "INSERT INTO event_signups (id, session_id, club_id, member_id, guests, guest_names, status, created_at, updated_at) VALUES (?, ?, ?, ?, 0, '[]', ?, ?, ?)", newId(), f.id, ctx.clubId, mid, status, t, t))
  }
  // tonight's game got a page too: three confirmed players who have not arrived yet
  stmts.push(st(db, "INSERT INTO game_events (session_id, club_id, share_key, fee, details, guests_max, created_at, updated_at) VALUES (?, ?, 'demotonight1', 150, 'Bring water. Games to 11.', 1, ?, ?)", liveSid, ctx.clubId, t, t))
  for (const [name, gender, guests, paid] of [['Cora Lim', 'female', 1, true], ['Elle Navarro', 'female', 0, true], ['Paul Sison', 'male', 0, false]] as const) {
    const mid = member(name, gender)
    stmts.push(st(db, "INSERT INTO event_signups (id, session_id, club_id, member_id, guests, guest_names, status, paid, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '[]', 'confirmed', ?, ?, ?)",
      newId(), liveSid, ctx.clubId, mid, guests, paid ? 1 : 0, t, t))
  }
  await db.batch(stmts)
}
