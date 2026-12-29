import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handle, SIGNUP_LIMITS, type Env } from '@/server/api'
import { MEMBER_LIMITS } from '@/server/members'
import { jitterDb, raceDb, testDb } from '../support/sqlite'

type Res = { status: number; ok: boolean; data?: any; error?: { code: string; message: string } }
let env: Env & { DB: ReturnType<typeof testDb> }
const SETUP = 'test-setup-key-0123456789abcdef'

async function call(method: string, path: string, body?: unknown, token?: string, ip = '203.0.113.7'): Promise<Res> {
  const r = await handle(new Request(`https://club.test${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }), env)
  return { status: r.status, ...(await r.json()) as { ok: boolean } }
}
const op = (token: string, name: string, args: unknown) => call('POST', `/api/op/${name}`, args, token)
async function signIn(code: string) { const r = await call('POST', '/api/auth/redeem', { code }); expect(r.ok).toBe(true); return r.data.token as string }

async function newClub() {
  const s = await call('POST', '/api/setup', { name: 'Sunset Smash', slug: 'sunset-smash', owner_label: 'Christian' })
  expect(s.status).toBe(201)
  const owner = await signIn(s.data.owner_code)
  return { owner, ownerCode: s.data.owner_code as string }
}
async function roster(token: string, list: [string, 'male' | 'female', number][]) {
  const ids: Record<string, string> = {}
  for (const [n, g, r] of list) { const x = await op(token, 'registerPlayer', { display_name: n, gender: g, rating: r }); expect(x.ok, JSON.stringify(x)).toBe(true); ids[n] = x.data.id }
  return ids
}
const state = (t: string) => call('GET', '/api/state', undefined, t).then(r => r.data)

beforeEach(() => { env = { DB: testDb(), SETUP_KEY: SETUP } })

describe('fresh screen with an action', () => {
  it('sends the new club state back with the answer when asked, so the app needs no second trip', async () => {
    const { owner } = await newClub()
    const r = await call('POST', '/api/op/registerPlayer?with=state', { display_name: 'Ana Cruz', gender: 'female', rating: 1300 }, owner) as unknown as { ok: boolean; data: { id: string }; state: { players: { id: string }[]; seq: number } }
    expect(r.ok).toBe(true)
    expect(r.state.players.map(p => p.id)).toContain(r.data.id)
    const plain = await op(owner, 'registerPlayer', { display_name: 'Ben Uy', gender: 'male', rating: 1200 }) as unknown as { state?: unknown }
    expect(plain.state).toBeUndefined()
  })
})

describe('paste a list of players', () => {
  it('adds new names with their gender and skips names already in the club', async () => {
    const { owner } = await newClub()
    await roster(owner, [['Ana Cruz', 'female', 1300]])
    const r = await op(owner, 'addPlayers', { players: [
      { display_name: 'Jair Ligaya', gender: 'male' }, { display_name: ' ana  cruz ', gender: 'female' },
      { display_name: 'Mayor G Gokiangkee', gender: 'female' }, { display_name: 'jair ligaya', gender: 'male' },
    ], level: 'advanced' })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    expect(r.data).toEqual({ added: ['Jair Ligaya', 'Mayor G Gokiangkee'], skipped: ['ana cruz', 'jair ligaya'] })
    const ps = (await state(owner)).players as { display_name: string; gender: string; current_rating: number }[]
    expect(ps.find(p => p.display_name === 'Jair Ligaya')).toMatchObject({ gender: 'male', current_rating: 1600 })
    expect(ps.filter(p => p.display_name.toLowerCase() === 'ana cruz')).toHaveLength(1)
    const again = await op(owner, 'addPlayers', { players: [{ display_name: 'Jair Ligaya', gender: 'male' }] })
    expect(again.data).toEqual({ added: [], skipped: ['Jair Ligaya'] })
  })
  it('is only for admins', async () => {
    const { owner } = await newClub()
    const c = await op(owner, 'createAccessCode', { label: 'Desk', role: 'scorer' })
    const scorer = await signIn(c.data.code)
    expect((await op(scorer, 'addPlayers', { players: [{ display_name: 'Bo' }] })).status).toBe(403)
  })
})

describe('remove several players at once', () => {
  it('archives and restores a group, checks them out, and is only for admins', async () => {
    const { owner } = await newClub()
    await op(owner, 'addPlayers', { players: [{ display_name: 'Ana' }, { display_name: 'Ben' }, { display_name: 'Cy' }] })
    const ps = (await state(owner)).players as { id: string; display_name: string }[]
    const ids = ps.filter(p => p.display_name !== 'Cy').map(p => p.id)
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    expect((await op(owner, 'checkIn', { session_id: sid, player_id: ids[0] })).ok).toBe(true)
    const c = await op(owner, 'createAccessCode', { label: 'Desk', role: 'scorer' })
    const scorer = await signIn(c.data.code)
    expect((await op(scorer, 'archivePlayers', { ids, archived: true })).status).toBe(403)
    expect((await op(owner, 'archivePlayers', { ids: [], archived: true })).ok).toBe(false)
    const r = await op(owner, 'archivePlayers', { ids, archived: true })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    expect(r.data).toEqual({ count: 2, archived: true })
    const st = await state(owner)
    expect(st.players.filter((p: any) => p.archived_at).map((p: any) => p.display_name).sort()).toEqual(['Ana', 'Ben'])
    expect(st.live.queue.find((q: any) => q.player_id === ids[0]).state).toBe('left')
    expect((await call('GET', '/api/audit', undefined, owner)).data.some((x: any) => x.action === 'player.archive_many')).toBe(true)
    expect((await op(owner, 'archivePlayers', { ids, archived: false })).ok).toBe(true)
    expect((await state(owner)).players.every((p: any) => !p.archived_at)).toBe(true)
  })
})

describe('standby before play starts', () => {
  it('stops the wait clocks and the draw, keeps the line, and starts the clocks again from where they stopped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const T = Date.UTC(2026, 11, 17, 7, 0)
      vi.setSystemTime(T)
      const { owner } = await newClub()
      const ids = await roster(owner, [['Ana', 'female', 1500], ['Ben', 'male', 1500], ['Cai', 'male', 1500], ['Dee', 'female', 1500], ['Eli', 'male', 1500]])
      const sid = (await op(owner, 'createSession', { title: 'Thursday open play', court_count: 1 })).data.id
      for (const n of ['Ana', 'Ben']) await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })
      vi.setSystemTime(T + 10 * 60_000)
      const on = await op(owner, 'setStandby', { session_id: sid, on: true, until: T + 3 * 3_600_000 })
      expect(on.ok, JSON.stringify(on)).toBe(true)
      expect((await state(owner)).live.session.config.standby).toEqual({ since: T + 10 * 60_000, until: T + 3 * 3_600_000 })
      // players still check in while on standby
      vi.setSystemTime(T + 60 * 60_000)
      for (const n of ['Cai', 'Dee', 'Eli']) expect((await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })).ok).toBe(true)
      expect((await op(owner, 'generateProposal', { session_id: sid })).error?.message).toMatch(/standby/)
      vi.setSystemTime(T + 3 * 3_600_000)
      const off = await op(owner, 'setStandby', { session_id: sid, on: false })
      expect(off.data).toMatchObject({ standby: false, paused_minutes: 170 })
      const live = (await state(owner)).live
      expect(live.session.config.standby).toBeUndefined()
      const since = Object.fromEntries(live.queue.map((q: { player_id: string; eligible_since: number }) => [q.player_id, q.eligible_since]))
      const now = T + 3 * 3_600_000
      // Ana and Ben keep the 10 minutes they waited before standby; the others start at zero
      expect(now - since[ids.Ana]).toBe(10 * 60_000)
      expect(now - since[ids.Ben]).toBe(10 * 60_000)
      for (const n of ['Cai', 'Dee', 'Eli']) expect(since[ids[n]]).toBe(now)
      const p = await op(owner, 'generateProposal', { session_id: sid, seed: 3 })
      expect(p.ok).toBe(true)
      expect([...p.data.team_a, ...p.data.team_b]).toEqual(expect.arrayContaining([ids.Ana, ids.Ben]))
      const audit = await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'session.%' ORDER BY rowid").all()
      expect((audit.results as { action: string }[]).map(r => r.action)).toEqual(expect.arrayContaining(['session.standby', 'session.resume']))
    } finally { vi.useRealTimers() }
  })
})

describe('setup and sign-in', () => {
  it('lets anyone make a club without a key, and gives a working owner code', async () => {
    env.SETUP_KEY = undefined
    const { owner } = await newClub()
    expect((await call('POST', '/api/setup', { name: 'Other', slug: 'sunset-smash' }, undefined, '198.51.100.1')).error?.code).toBe('PH_CONFLICT')
    const st = await state(owner)
    expect(st.club.name).toBe('Sunset Smash')
    expect(st.me.role).toBe('owner')
  })
  it('keeps app words and bad links out, and turns away a filled hidden field', async () => {
    expect((await call('POST', '/api/setup', { name: 'Admin club', slug: 'admin' })).error?.code).toBe('PH_CONFLICT')
    expect((await call('POST', '/api/setup', { name: 'Bad link', slug: '-x' })).error?.code).toBe('PH_INVALID')
    expect((await call('POST', '/api/setup', { name: 'Bot club', slug: 'bot-club', website: 'http://spam.example' })).status).toBe(400)
    expect((await call('POST', '/api/setup', { name: 'Real club', slug: 'real-club' })).status).toBe(201)
  })
  it('limits clubs per address each day, and the setup key skips the limit', async () => {
    for (let i = 1; i <= SIGNUP_LIMITS.perAddressPerDay; i++) expect((await call('POST', '/api/setup', { name: `Club ${i}`, slug: `club-${i}` })).status).toBe(201)
    const over = await call('POST', '/api/setup', { name: 'One more', slug: 'one-more' })
    expect(over.status).toBe(429)
    expect(over.error?.code).toBe('PH_LIMIT')
    expect((await call('POST', '/api/setup', { name: 'Next door', slug: 'next-door' }, undefined, '198.51.100.9')).status).toBe(201)
    expect((await call('POST', '/api/setup', { setup_key: SETUP, name: 'Owner extra', slug: 'owner-extra' })).status).toBe(201)
    expect((await call('POST', '/api/setup', { setup_key: 'wrong-key-0123456789abcdef', name: 'Nope', slug: 'nope-club' })).status).toBe(429)
  })
  it('limits clubs across everyone each hour', async () => {
    const was = SIGNUP_LIMITS.allPerHour
    SIGNUP_LIMITS.allPerHour = 2
    try {
      expect((await call('POST', '/api/setup', { name: 'A club', slug: 'a-club' }, undefined, '192.0.2.1')).status).toBe(201)
      expect((await call('POST', '/api/setup', { name: 'B club', slug: 'b-club' }, undefined, '192.0.2.2')).status).toBe(201)
      expect((await call('POST', '/api/setup', { name: 'C club', slug: 'c-club' }, undefined, '192.0.2.3')).status).toBe(429)
    } finally { SIGNUP_LIMITS.allPerHour = was }
  })
  it('rejects wrong codes, missing tokens and turned-off codes', async () => {
    const { owner } = await newClub()
    expect((await call('POST', '/api/auth/redeem', { code: 'PH-AAAA-BBBB-CCCC-DDDD' })).status).toBe(401)
    expect((await call('GET', '/api/state')).status).toBe(401)
    const sc = await op(owner, 'createAccessCode', { label: 'Front desk', role: 'scorer' })
    const t = await signIn(sc.data.code.toLowerCase().replace(/-/g, ' '))
    expect((await state(t)).me.role).toBe('scorer')
    expect((await op(owner, 'revokeAccessCode', { id: sc.data.id })).ok).toBe(true)
    expect((await call('GET', '/api/state', undefined, t)).status).toBe(401)
    expect((await call('POST', '/api/auth/redeem', { code: sc.data.code })).status).toBe(401)
  })
  it('limits what each role can do', async () => {
    const { owner } = await newClub()
    const admin = await signIn((await op(owner, 'createAccessCode', { label: 'Ana', role: 'admin' })).data.code)
    expect((await op(admin, 'createAccessCode', { label: 'Bo', role: 'admin' })).status).toBe(403)
    const scorer = await signIn((await op(admin, 'createAccessCode', { label: 'Cy', role: 'scorer' })).data.code)
    const player = await signIn((await op(admin, 'createAccessCode', { label: 'Di', role: 'player' })).data.code)
    const ids = await roster(admin, [['Ana', 'female', 1400]])
    expect((await op(scorer, 'adjustRating', { player_id: ids.Ana, rating: 1500, reason: 'test' })).status).toBe(403)
    expect((await op(scorer, 'updateSettings', { settings: { k_factor: 40 } })).status).toBe(403)
    expect((await op(player, 'registerPlayer', { display_name: 'Eve' })).status).toBe(403)
    expect((await call('GET', '/api/codes', undefined, scorer)).status).toBe(403)
    // contact details are only shown to admins
    await op(admin, 'updatePlayer', { id: ids.Ana, email: 'ana@example.com' })
    expect((await state(admin)).players[0].email).toBe('ana@example.com')
    expect((await state(scorer)).players[0].email).toBeUndefined()
  })
  it('keeps clubs apart', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Ana', 'female', 1400]])
    const other = await call('POST', '/api/setup', { setup_key: SETUP, name: 'Other club', slug: 'other-club' })
    const t2 = await signIn(other.data.owner_code)
    expect((await state(t2)).players).toHaveLength(0)
    expect((await op(t2, 'adjustRating', { player_id: ids.Ana, rating: 1500, reason: 'steal' })).error?.code).toBe('PH_NOT_FOUND')
  })
})

describe('a full open play session', () => {
  it('registers, draws fair teams, scores, saves and requeues', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Ana', 'female', 1500], ['Ben', 'male', 1500], ['Cai', 'male', 1500], ['Dee', 'female', 1500], ['Eli', 'male', 1300], ['Fay', 'female', 1700]])
    // duplicate names need confirmation; a replayed request id adds nothing twice
    expect((await op(owner, 'registerPlayer', { display_name: ' ana ' })).error?.code).toBe('PH_DUPLICATE_NAME')
    const r1 = await op(owner, 'registerPlayer', { display_name: 'Ana', confirm_duplicate: true, request_id: 'req-ana-2nd' })
    const r2 = await op(owner, 'registerPlayer', { display_name: 'Ana', confirm_duplicate: true, request_id: 'req-ana-2nd' })
    expect(r2.data.id).toBe(r1.data.id)
    expect((await state(owner)).players).toHaveLength(7)

    const sess = await op(owner, 'createSession', { title: 'Friday open play', court_count: 2, mode: 'balanced', format: 'open' })
    const sid = sess.data.id
    expect((await op(owner, 'createSession', {})).error?.code).toBe('PH_CONFLICT')
    expect((await op(owner, 'generateProposal', { session_id: sid })).error?.code).toBe('PH_UNAVAILABLE')
    for (const n of ['Ana', 'Ben', 'Cai', 'Dee', 'Eli', 'Fay']) expect((await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })).ok).toBe(true)

    const p = await op(owner, 'generateProposal', { session_id: sid, seed: 5 })
    expect(p.ok).toBe(true)
    expect(new Set([...p.data.team_a, ...p.data.team_b])).toEqual(new Set([ids.Ana, ids.Ben, ids.Cai, ids.Dee]))
    expect(p.data.explanation.players).toHaveLength(4)
    const st1 = await state(owner)
    const [c1, c2] = st1.live.courts
    // same request id twice gives the same match; a second court for the same proposal is refused
    const a1 = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: c1.id, request_id: 'assign-req-1' })
    const a2 = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: c1.id, request_id: 'assign-req-1' })
    expect(a1.ok).toBe(true)
    expect(a2.data.id).toBe(a1.data.id)
    expect((await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: c2.id })).error?.code).toBe('PH_STALE')
    expect((await op(owner, 'checkOut', { session_id: sid, player_id: ids.Ana })).error?.code).toBe('PH_CONFLICT')
    expect((await op(owner, 'setCourtAvailable', { session_court_id: c1.id, available: false })).error?.code).toBe('PH_CONFLICT')

    // only 2 wait now, so no second match yet
    expect((await op(owner, 'generateProposal', { session_id: sid })).error?.message).toMatch(/needs 4 waiting players. 2 waiting/)

    const mid = a1.data.id
    let v = 0
    for (let i = 0; i < 5; i++) { const s = await op(owner, 'recordScore', { match_id: mid, team: 'B', delta: 1, expected_version: v }); expect(s.ok).toBe(true); v = s.data.version }
    expect((await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: 0 })).error?.code).toBe('PH_STALE')
    expect((await op(owner, 'finalizeMatch', { match_id: mid, expected_version: v })).error?.code).toBe('PH_INVALID')
    for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).data.version
    expect((await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).error?.code).toBe('PH_CONFLICT')
    v = (await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: -1, expected_version: v })).data.version
    v = (await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).data.version
    const fin = await op(owner, 'finalizeMatch', { match_id: mid, expected_version: v, request_id: 'finalize-1' })
    expect(fin.ok).toBe(true)
    expect(fin.data.winning_team).toBe('A')
    // fixed points, 11-5 between even pairs: winners Win +10 and Big win +3, losers Loss -8
    expect(fin.data.changes.map((c: any) => c.delta)).toEqual([13, 13, -8, -8])
    expect((await op(owner, 'finalizeMatch', { match_id: mid, expected_version: v, request_id: 'finalize-1' })).data).toEqual(fin.data)

    const st2 = await state(owner)
    const q = st2.live.queue.filter((x: any) => x.state === 'waiting').sort((x: any, y: any) => x.eligible_since - y.eligible_since || x.queue_order - y.queue_order)
    expect(q.slice(0, 2).map((x: any) => x.player_id).sort()).toEqual([ids.Eli, ids.Fay].sort())
    expect(q.filter((x: any) => x.games_played === 1)).toHaveLength(4)
    const res = await call('GET', '/api/results', undefined, owner)
    expect(res.data.matches).toHaveLength(1)
    expect(res.data.rating_history.filter((h: any) => h.reason === 'match')).toHaveLength(4)
  })

  it('cancelling puts players back in their old place', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1400], ['A2', 'male', 1400], ['A3', 'male', 1400], ['A4', 'male', 1400], ['A5', 'male', 1400]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const before = (await state(owner)).live.queue
    const p = await op(owner, 'generateProposal', { session_id: sid })
    const court = (await state(owner)).live.courts[0].id
    const m = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })
    expect((await op(owner, 'cancelMatch', { match_id: m.data.id, reason: 'x' })).error?.code).toBe('PH_INVALID')
    expect((await op(owner, 'cancelMatch', { match_id: m.data.id, reason: 'Wrong court' })).ok).toBe(true)
    const after = (await state(owner)).live.queue
    for (const b of before) expect(after.find((x: any) => x.player_id === b.player_id).eligible_since).toBe(b.eligible_since)
    expect(after.every((x: any) => x.state === 'waiting')).toBe(true)
    const audit = await call('GET', '/api/audit', undefined, owner)
    expect(audit.data.some((x: any) => x.action === 'match.cancel')).toBe(true)
  })

  it('does not let a new check-in spoil teams already drawn, but a returning earlier player does', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1400], ['A2', 'male', 1400], ['A3', 'male', 1400], ['A4', 'male', 1400], ['A5', 'male', 1400], ['A6', 'male', 1400], ['A7', 'male', 1400], ['A8', 'male', 1400], ['A9', 'male', 1400]])
    const sid = (await op(owner, 'createSession', { court_count: 2 })).data.id
    for (const n of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8']) await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })
    const [c1, c2] = (await state(owner)).live.courts
    const p1 = await op(owner, 'generateProposal', { session_id: sid })
    const m1 = await op(owner, 'assignMatch', { proposal_id: p1.data.id, session_court_id: c1.id })
    const p2 = await op(owner, 'generateProposal', { session_id: sid })
    await op(owner, 'checkIn', { session_id: sid, player_id: ids.A9 })
    expect((await op(owner, 'assignMatch', { proposal_id: p2.data.id, session_court_id: c2.id })).ok).toBe(true)
    // cancel match 2, draw its four again, then cancel match 1: A1 to A4 now wait longer than the drawn four
    const m2 = (await state(owner)).live.matches.find((m: any) => m.session_court_id === c2.id)
    expect((await op(owner, 'cancelMatch', { match_id: m2.id, reason: 'Paddle broke' })).ok).toBe(true)
    const p4 = await op(owner, 'generateProposal', { session_id: sid })
    expect(p4.ok).toBe(true)
    expect((await op(owner, 'cancelMatch', { match_id: m1.data.id, reason: 'Rain on court 1' })).ok).toBe(true)
    expect((await op(owner, 'assignMatch', { proposal_id: p4.data.id, session_court_id: c2.id })).error?.code).toBe('PH_STALE')
  })

  it('re-draws names among players level in line and still lets the four start', async () => {
    const { owner } = await newClub()
    const names = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8']
    const ids = await roster(owner, names.map(n => [n, 'male', 1400] as [string, 'male', number]))
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const n of names) await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })
    const p1 = await op(owner, 'generateProposal', { session_id: sid, seed: 3 })
    const four = (p: any) => [...p.data.team_a, ...p.data.team_b].sort().join()
    let p = p1
    let changed = false
    for (let i = 0; i < 4 && !changed; i++) {
      p = await op(owner, 'generateProposal', { session_id: sid, redraw: true, seed: 11 + i })
      expect(p.ok).toBe(true)
      changed = four(p) !== four(p1)
    }
    expect(changed).toBe(true)
    const [c1] = (await state(owner)).live.courts
    expect((await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: c1.id })).ok).toBe(true)
  })

  it('keeps one match per court and per player when two devices assign at once', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1400], ['A2', 'male', 1400], ['A3', 'male', 1400], ['A4', 'male', 1400], ['A5', 'male', 1400], ['A6', 'male', 1400]])
    const sid = (await op(owner, 'createSession', { court_count: 2 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const p = await op(owner, 'generateProposal', { session_id: sid })
    const [c1, c2] = (await state(owner)).live.courts
    const guardHits: unknown[] = []
    env = { ...env, DB: Object.assign(raceDb(env.DB, e => guardHits.push(e)), { raw: env.DB.raw }) }
    const both = await Promise.all([
      op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: c1.id }),
      op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: c2.id }),
    ])
    expect(both.filter(r => r.ok)).toHaveLength(1)
    expect(both.find(r => !r.ok)?.error?.code).toBe('PH_STALE')
    const st = await state(owner)
    expect(st.live.matches.filter((m: any) => m.status === 'assigned')).toHaveLength(1)
    expect(st.live.queue.filter((q: any) => q.state === 'reserved')).toHaveLength(4)
    expect(guardHits.length).toBeGreaterThan(0) // the loser really did collide and was rolled back
  })

  it('handles two scorers tapping the same match at once', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1400], ['A2', 'male', 1400], ['A3', 'male', 1400], ['A4', 'male', 1400]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const p = await op(owner, 'generateProposal', { session_id: sid })
    const m = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: (await state(owner)).live.courts[0].id })
    env = { ...env, DB: Object.assign(jitterDb(env.DB), { raw: env.DB.raw }) }
    const r = await Promise.all([0, 1].map(() => op(owner, 'recordScore', { match_id: m.data.id, team: 'A', delta: 1, expected_version: 0 })))
    expect(r.filter(x => x.ok)).toHaveLength(1)
    expect(r.find(x => !x.ok)?.error?.code).toBe('PH_STALE')
    const live = (await state(owner)).live.matches[0]
    expect([live.score_a, live.version]).toEqual([1, 1])
  })
})

describe('formats and ratings', () => {
  it('draws mixed teams with one man and one woman each, and explains shortfalls', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['M1', 'male', 1400], ['M2', 'male', 1400], ['M3', 'male', 1400], ['W1', 'female', 1400]])
    const sid = (await op(owner, 'createSession', { format: 'mixed' })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const bad = await op(owner, 'generateProposal', { session_id: sid })
    expect(bad.error?.message).toBe('Mixed doubles needs 2 men and 2 women waiting. 3 men and 1 woman waiting.')
    const w2 = await roster(owner, [['W2', 'female', 1400]])
    await op(owner, 'checkIn', { session_id: sid, player_id: w2.W2 })
    const ok = await op(owner, 'generateProposal', { session_id: sid })
    const g = (await state(owner)).players.reduce((m: any, p: any) => ({ ...m, [p.id]: p.gender }), {})
    for (const t of [ok.data.team_a, ok.data.team_b]) expect(t.map((i: string) => g[i]).sort()).toEqual(['female', 'male'])
  })
  it('gives underdogs Win, Upset win and Big win for an 11-0 upset and leaves casual games unrated', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['L1', 'male', 1500], ['L2', 'male', 1500], ['H1', 'male', 1700], ['H2', 'male', 1700]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const court = (await state(owner)).live.courts[0].id
    const p = await op(owner, 'manualProposal', { session_id: sid, team_a: [ids.L1, ids.L2], team_b: [ids.H1, ids.H2], reason: 'Grudge match' })
    const m = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })
    let v = 0
    for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: m.data.id, team: 'A', delta: 1, expected_version: v })).data.version
    const f = await op(owner, 'finalizeMatch', { match_id: m.data.id, expected_version: v })
    expect(Object.fromEntries(f.data.changes.map((c: any) => [c.player_id, c.delta]))).toEqual({ [ids.L1]: 18, [ids.L2]: 18, [ids.H1]: -8, [ids.H2]: -8 })
    const res0 = await call('GET', '/api/results', undefined, owner)
    expect(JSON.parse(res0.data.match_players.find((x: any) => x.player_id === ids.L1).rating_parts).map((x: any) => x.k)).toEqual(['win', 'upset', 'big_win'])

    const p2 = await op(owner, 'generateProposal', { session_id: sid })
    const m2 = await op(owner, 'assignMatch', { proposal_id: p2.data.id, session_court_id: court, ranked: false })
    v = 0
    for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: m2.data.id, team: 'B', delta: 1, expected_version: v })).data.version
    const f2 = await op(owner, 'finalizeMatch', { match_id: m2.data.id, expected_version: v })
    expect(f2.data.changes.every((c: any) => c.delta === 0)).toBe(true)
    const audit = await call('GET', '/api/audit', undefined, owner)
    expect(audit.data.some((x: any) => x.action === 'match.assign_manual' && JSON.parse(x.details).reason === 'Grudge match')).toBe(true)
  })
  it('gives a new player the same points as a settled partner', async () => {
    const { owner } = await newClub()
    expect((await op(owner, 'updateSettings', { settings: { min_rank_games: 1 } })).ok).toBe(true)
    const ids = await roster(owner, [['S1', 'male', 1400], ['S2', 'male', 1400], ['S3', 'male', 1400], ['S4', 'male', 1400], ['N1', 'male', 1400]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const court = (await state(owner)).live.courts[0].id
    const play = async (a: string[], b: string[]) => {
      const p = await op(owner, 'manualProposal', { session_id: sid, team_a: a, team_b: b, reason: 'Test game' })
      const m = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })
      let v = 0
      for (let i = 0; i < 9; i++) v = (await op(owner, 'recordScore', { match_id: m.data.id, team: 'B', delta: 1, expected_version: v })).data.version
      for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: m.data.id, team: 'A', delta: 1, expected_version: v })).data.version
      return (await op(owner, 'finalizeMatch', { match_id: m.data.id, expected_version: v })).data
    }
    await play([ids.S1, ids.S2], [ids.S3, ids.S4])
    const f = await play([ids.S1, ids.N1], [ids.S3, ids.S4])
    const d = Object.fromEntries(f.changes.map((c: any) => [c.player_id, c.delta]))
    expect(d[ids.N1]).toBe(d[ids.S1])
    expect(d[ids.N1]).toBe(10)
  })
  it('recounts past games with fixed points and can undo the recount', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['R1', 'male', 1200], ['R2', 'male', 1200], ['R3', 'male', 1400], ['R4', 'male', 1400]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const court = (await state(owner)).live.courts[0].id
    const play = async (a: string[], b: string[], sa: number, sb: number) => {
      const p = await op(owner, 'manualProposal', { session_id: sid, team_a: a, team_b: b, reason: 'Test game' })
      const m = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })
      let v = 0
      for (let i = 0; i < sb; i++) v = (await op(owner, 'recordScore', { match_id: m.data.id, team: 'B', delta: 1, expected_version: v })).data.version
      for (let i = 0; i < sa; i++) v = (await op(owner, 'recordScore', { match_id: m.data.id, team: 'A', delta: 1, expected_version: v })).data.version
      return (await op(owner, 'finalizeMatch', { match_id: m.data.id, expected_version: v })).data
    }
    await play([ids.R1, ids.R2], [ids.R3, ids.R4], 11, 3) // upset, big win: +18 / -8
    await play([ids.R3, ids.R4], [ids.R1, ids.R2], 11, 9) // 1392 v 1218: +10 / tough opponent and close game -3
    const before = Object.fromEntries((await state(owner)).players.map((p: any) => [p.id, p.current_rating]))
    expect(before[ids.R1]).toBe(1200 + 18 - 3)
    // the club changes its numbers, then recounts
    expect((await op(owner, 'updateSettings', { settings: { pts_win: 20 } })).ok).toBe(true)
    expect((await op(owner, 'recountRatings', {})).error?.code).toBe('PH_INVALID')
    const rc = await op(owner, 'recountRatings', { confirm: 'RECOUNT' })
    expect(rc.ok).toBe(true)
    expect(rc.data.games).toBe(2)
    const after = Object.fromEntries((await state(owner)).players.map((p: any) => [p.id, p.current_rating]))
    expect(after[ids.R1]).toBe(1200 + 28 - 3)
    expect(after[ids.R3]).toBe(1400 - 8 + 20)
    const res = await call('GET', '/api/results', undefined, owner)
    const first = res.data.match_players.filter((x: any) => x.player_id === ids.R1).sort((x: any, y: any) => x.rating_before - y.rating_before)[0]
    expect(JSON.parse(first.rating_parts)[0]).toMatchObject({ k: 'win', pts: 20 })
    expect(res.data.rating_history.filter((h: any) => h.reason === 'match' && h.player_id === ids.R1).map((h: any) => h.delta)).toEqual([28, -3])
    expect((await state(owner)).recount.can_undo).toBe(true)
    // undo puts every number back
    expect((await op(owner, 'undoRecount', {})).ok).toBe(true)
    const back = Object.fromEntries((await state(owner)).players.map((p: any) => [p.id, p.current_rating]))
    expect(back).toEqual(before)
    expect((await op(owner, 'undoRecount', {})).error?.code).toBe('PH_NOT_FOUND')
  })
  it('records admin rating changes with a reason, but not during a match', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1400]])
    expect((await op(owner, 'adjustRating', { player_id: ids.A1, rating: 1550, reason: 'Moved up after coach review' })).ok).toBe(true)
    const r = await call('GET', `/api/results?player=${ids.A1}`, undefined, owner)
    expect(r.data.rating_history.map((h: any) => [h.reason, h.rating_after])).toEqual([['initial', 1400], ['admin_adjustment', 1550]])
  })
})

describe('start fresh', () => {
  it('puts ratings back, clears every game, and sends players on court back to the queue', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['L1', 'male', 1500], ['L2', 'male', 1500], ['H1', 'male', 1700], ['H2', 'male', 1700]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const court = (await state(owner)).live.courts[0].id
    const p = await op(owner, 'manualProposal', { session_id: sid, team_a: [ids.L1, ids.L2], team_b: [ids.H1, ids.H2], reason: 'Test' })
    const m = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })
    let v = 0
    for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: m.data.id, team: 'A', delta: 1, expected_version: v })).data.version
    expect((await op(owner, 'finalizeMatch', { match_id: m.data.id, expected_version: v })).ok).toBe(true)
    await op(owner, 'adjustRating', { player_id: ids.H1, rating: 1900, reason: 'Testing the app' })
    // a second game still on court
    const p2 = await op(owner, 'generateProposal', { session_id: sid })
    const m2 = await op(owner, 'assignMatch', { proposal_id: p2.data.id, session_court_id: court })
    expect(m2.ok, JSON.stringify(m2)).toBe(true)

    const no = await op(owner, 'startFresh', {})
    expect(no.ok).toBe(false)
    const yes = await op(owner, 'startFresh', { confirm: 'START FRESH' })
    expect(yes.ok, JSON.stringify(yes)).toBe(true)
    expect(yes.data).toEqual({ games_cleared: 2, ratings_reset: 4 })

    const s = await state(owner)
    expect(Object.fromEntries(s.players.map((x: any) => [x.display_name, x.current_rating]))).toEqual({ L1: 1500, L2: 1500, H1: 1700, H2: 1700 })
    expect(s.live.matches).toEqual([])
    expect(s.live.match_players).toEqual([])
    expect(s.live.queue.map((q: any) => q.state).sort()).toEqual(['waiting', 'waiting', 'waiting', 'waiting'])
    expect(s.live.queue.every((q: any) => q.games_played === 0)).toBe(true)
    const r = await call('GET', `/api/results?player=${ids.H1}`, undefined, owner)
    expect(r.data.rating_history.map((h: any) => h.reason)).toEqual(['initial'])
    // the club can play again straight away
    const p3 = await op(owner, 'generateProposal', { session_id: sid })
    expect((await op(owner, 'assignMatch', { proposal_id: p3.data.id, session_court_id: court })).ok).toBe(true)
  })
})

describe('who serves', () => {
  it('starts at 0-0-2, goes to the second server, then side out, and points keep the server', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1500], ['A2', 'male', 1500], ['B1', 'male', 1500], ['B2', 'male', 1500]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const court = (await state(owner)).live.courts[0].id
    const p = await op(owner, 'manualProposal', { session_id: sid, team_a: [ids.A1, ids.A2], team_b: [ids.B1, ids.B2], reason: 'Test' })
    const m = (await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })).data
    const [a1, a2] = [ids.A1, ids.A2].sort(), [b1, b2] = [ids.B1, ids.B2].sort()
    const lost = async (v: number) => { const r = await op(owner, 'setServe', { match_id: m.id, action: 'lost', expected_version: v }); expect(r.ok, JSON.stringify(r)).toBe(true); return r.data }
    // 0-0-2: Team A has one server at the start, so losing the rally is a side out
    let r = await lost(0)
    expect(r.serve).toMatchObject({ team: 'B', num: 1, player: b1 })
    r = await lost(r.version)
    expect(r.serve).toMatchObject({ team: 'B', num: 2, player: b2 })
    r = await lost(r.version)
    expect(r.serve).toMatchObject({ team: 'A', num: 1, player: a1 })
    // Team A scores: same server keeps serving
    const pt = await op(owner, 'recordScore', { match_id: m.id, team: 'A', delta: 1, expected_version: r.version })
    r = await lost(pt.data.version)
    expect(r.serve).toMatchObject({ team: 'A', num: 2, player: a2 })
    r = await lost(r.version)
    // Team B at 0 points: the player who started on the right serves first
    expect(r.serve).toMatchObject({ team: 'B', num: 1, player: b1 })
    expect((await state(owner)).live.session.config.serve[m.id]).toMatchObject({ team: 'B', num: 1 })
    // pick the server by hand, and turn it off for rally scoring
    const set = await op(owner, 'setServe', { match_id: m.id, action: 'set', team: 'A', player_id: a2, num: 1, expected_version: r.version })
    expect(set.data.serve).toMatchObject({ team: 'A', num: 1, player: a2 })
    const off = await op(owner, 'setServe', { match_id: m.id, action: 'off', expected_version: set.data.version })
    expect(off.data.serve.off).toBe(true)
    expect((await op(owner, 'setServe', { match_id: m.id, action: 'lost', expected_version: off.data.version })).ok).toBe(false)
    // an old version is refused, so two phones never fight
    expect((await op(owner, 'setServe', { match_id: m.id, action: 'on', expected_version: 0 })).error?.code).toBe('PH_STALE')
  })
})

describe('change a player on court', () => {
  it('swaps before the first point, and the player who comes off keeps their place', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1500], ['A2', 'male', 1500], ['B1', 'male', 1500], ['B2', 'male', 1500], ['W5', 'male', 1400]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const court = (await state(owner)).live.courts[0].id
    const before = (await state(owner)).live.queue.find((q: any) => q.player_id === ids.A1).eligible_since
    const p = await op(owner, 'manualProposal', { session_id: sid, team_a: [ids.A1, ids.A2], team_b: [ids.B1, ids.B2], reason: 'Test' })
    const m = (await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })).data
    const sw = await op(owner, 'swapPlayer', { match_id: m.id, out_id: ids.A1, in_id: ids.W5 })
    expect(sw.ok, JSON.stringify(sw)).toBe(true)
    const s = await state(owner)
    expect(s.live.match_players.filter((x: any) => x.team === 'A' && x.active).map((x: any) => x.player_id).sort()).toEqual([ids.A2, ids.W5].sort())
    const a1 = s.live.queue.find((q: any) => q.player_id === ids.A1)
    expect(a1).toMatchObject({ state: 'waiting', reserved_match_id: null, eligible_since: before })
    expect(s.live.queue.find((q: any) => q.player_id === ids.W5)).toMatchObject({ state: 'reserved', reserved_match_id: m.id })
    // after the first point the teams are locked
    const v = (await op(owner, 'recordScore', { match_id: m.id, team: 'A', delta: 1, expected_version: (s.live.matches[0].version) })).data.version
    expect(v).toBeGreaterThan(0)
    expect((await op(owner, 'swapPlayer', { match_id: m.id, out_id: ids.A2, in_id: ids.A1 })).ok).toBe(false)
  })
})

describe('merge a player who is in the roster twice', () => {
  it('moves the games and history onto the player we keep and archives the other', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Christian', 'male', 1500], ['Christian B', 'male', 1200], ['B1', 'male', 1500], ['B2', 'male', 1500], ['A2', 'male', 1500]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of [ids['Christian B'], ids.A2, ids.B1, ids.B2]) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const court = (await state(owner)).live.courts[0].id
    const p = await op(owner, 'manualProposal', { session_id: sid, team_a: [ids['Christian B'], ids.A2], team_b: [ids.B1, ids.B2], reason: 'Test' })
    const m = (await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })).data
    // not while on court
    expect((await op(owner, 'mergePlayers', { keep: ids.Christian, remove: ids['Christian B'] })).ok).toBe(false)
    let v = 0
    for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: m.id, team: 'A', delta: 1, expected_version: v })).data.version
    await op(owner, 'finalizeMatch', { match_id: m.id, expected_version: v })
    const r = await op(owner, 'mergePlayers', { keep: ids.Christian, remove: ids['Christian B'] })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    const s = await state(owner)
    const kept = s.players.find((x: any) => x.id === ids.Christian)
    expect(kept).toMatchObject({ archived_at: null, ranked_games: 1, ranked_wins: 1, current_rating: 1500 })
    expect(s.players.find((x: any) => x.id === ids['Christian B']).archived_at).not.toBeNull()
    expect(s.live.queue.find((q: any) => q.player_id === ids.Christian)?.state).toBe('waiting')
    expect(s.live.queue.some((q: any) => q.player_id === ids['Christian B'])).toBe(false)
    const res = await call('GET', `/api/results?player=${ids.Christian}`, undefined, owner)
    expect(res.data.match_players.some((x: any) => x.player_id === ids.Christian)).toBe(true)
  })
})

describe('club announcements', () => {
  it('posts, pins, removes, keeps other settings, and players can read them', async () => {
    const { owner } = await newClub()
    const a = await op(owner, 'postAnnouncement', { title: 'No games Sunday', body: 'The gym is closed.' })
    expect(a.ok, JSON.stringify(a)).toBe(true)
    const b = await op(owner, 'postAnnouncement', { title: 'New balls', pinned: false })
    let list = (await state(owner)).announcements as { id: string; title: string; pinned: boolean }[]
    expect(list.map(x => x.title)).toEqual(['New balls', 'No games Sunday'])
    await op(owner, 'updateAnnouncement', { id: a.data.id, pinned: true })
    list = (await state(owner)).announcements
    expect(list[0]).toMatchObject({ title: 'No games Sunday', pinned: true })
    // changing the match settings keeps the notes
    expect((await op(owner, 'updateSettings', { settings: { k_factor: 30 } })).ok).toBe(true)
    expect((await state(owner)).announcements).toHaveLength(2)
    expect((await state(owner)).settings.news).toBeUndefined()
    await op(owner, 'updateAnnouncement', { id: b.data.id, remove: true })
    expect(((await state(owner)).announcements as unknown[]).length).toBe(1)
    expect((await op(owner, 'postAnnouncement', { title: '' })).ok).toBe(false)
    const code = await op(owner, 'createAccessCode', { label: 'Ana', role: 'player' })
    const player = await signIn(code.data.code)
    expect((await state(player)).announcements[0].title).toBe('No games Sunday')
    expect((await op(player, 'postAnnouncement', { title: 'Hi' })).ok).toBe(false)
  })
})

describe('public board', () => {
  it('is hidden until the club turns it on, and shows names only', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1400], ['A2', 'male', 1400], ['A3', 'male', 1400], ['A4', 'male', 1400]])
    expect((await call('GET', '/api/public/sunset-smash')).status).toBe(404)
    await op(owner, 'updateClub', { public_visibility: true })
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of Object.values(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const b = await call('GET', '/api/public/sunset-smash')
    expect(b.ok).toBe(true)
    expect(b.data.queue).toHaveLength(4)
    expect(JSON.stringify(b.data)).not.toMatch(/[a-f0-9]{32}/)
  })

  it('answers a TV poll with a tiny reply when nothing changed, and the full board after a change', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['B1', 'male', 1400], ['B2', 'male', 1400]])
    await op(owner, 'updateClub', { public_visibility: true })
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    const first = await call('GET', '/api/public/sunset-smash')
    expect(typeof first.data.seq).toBe('number')
    const same = await call('GET', `/api/public/sunset-smash?since=${first.data.seq}`)
    expect(same.data).toEqual({ unchanged: true, seq: first.data.seq })
    await op(owner, 'checkIn', { session_id: sid, player_id: ids.B1 })
    const next = await call('GET', `/api/public/sunset-smash?since=${first.data.seq}`)
    expect(next.data.unchanged).toBeUndefined()
    expect(next.data.queue).toEqual(['B1'])
    expect(next.data.seq).toBeGreaterThan(first.data.seq)
  })
})

describe('player accounts, club search, QR check-in and schedules', () => {
  async function account(username: string, extra: Record<string, unknown> = {}, ip = '192.0.2.10') {
    const r = await call('POST', '/api/me/signup', { username, password: 'pickle-pass-1', display_name: username.toUpperCase(), ...extra }, undefined, ip)
    expect(r.status, JSON.stringify(r)).toBe(201)
    return r.data.token as string
  }

  it('makes an account, signs in, keeps profile fields and turns away a wrong password', async () => {
    const t = await account('maria_p')
    expect((await call('POST', '/api/me/signup', { username: 'maria_p', password: 'another-pass' })).error?.code).toBe('PH_CONFLICT')
    expect((await call('POST', '/api/me/signup', { username: 'x', password: 'short' })).status).toBe(400)
    const p = await call('POST', '/api/me/profile', { display_name: 'Maria P', area: 'Makati', gender: 'female', level: 'advanced' }, t)
    // players cannot set their own level: it stays Beginner
    expect(p.data).toMatchObject({ display_name: 'Maria P', area: 'Makati', gender: 'female', level: 'beginner' })
    expect((await call('POST', '/api/me/profile', { gender: 'lgbt' }, t)).status).toBe(400)
    expect((await call('POST', '/api/me/profile', { gender: 'unspecified' }, t)).status).toBe(400)
    expect((await call('POST', '/api/me/profile', { gender: 'other' }, t)).status).toBe(400)
    expect((await call('POST', '/api/me/signin', { username: 'maria_p', password: 'nope-nope-nope' })).error?.code).toBe('PH_AUTH')
    const s = await call('POST', '/api/me/signin', { username: 'MARIA_P', password: 'pickle-pass-1' })
    expect(s.ok).toBe(true)
    expect((await call('GET', '/api/me', undefined, s.data.token)).data.member.username).toBe('maria_p')
    expect(JSON.stringify(s.data)).not.toMatch(/pass_hash|pass_salt/)
    // a new password signs other devices out
    expect((await call('POST', '/api/me/password', { current: 'pickle-pass-1', next: 'new-pickle-pass' }, t)).ok).toBe(true)
    expect((await call('GET', '/api/me', undefined, s.data.token)).status).toBe(401)
    expect((await call('GET', '/api/me', undefined, t)).ok).toBe(true)
  })

  it('limits sign-ups per address and wrong passwords per name', async () => {
    for (let i = 0; i < MEMBER_LIMITS.signupsPerAddressPerDay; i++) await account(`user_${i}`, {}, '192.0.2.50')
    expect((await call('POST', '/api/me/signup', { username: 'one_more', password: 'pickle-pass-1' }, undefined, '192.0.2.50')).status).toBe(429)
    await account('guarded')
    for (let i = 0; i < MEMBER_LIMITS.failedSigninsPerName; i++) await call('POST', '/api/me/signin', { username: 'guarded', password: 'wrong-wrong' }, undefined, `198.18.0.${i}`)
    expect((await call('POST', '/api/me/signin', { username: 'guarded', password: 'pickle-pass-1' }, undefined, '198.18.1.1')).status).toBe(429)
  })

  it('stores a profile photo and serves it, and refuses files that are not pictures', async () => {
    const t = await account('photo_guy')
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const r = await call('POST', '/api/me/photo', { image: `data:image/png;base64,${png}` }, t)
    expect(r.data.photo_key).toMatch(/^[a-f0-9]{32}$/)
    const img = await handle(new Request(`https://club.test/api/photos/${r.data.photo_key}`), env)
    expect(img.headers.get('Content-Type')).toBe('image/png')
    expect(img.headers.get('Cache-Control')).toContain('immutable')
    expect((await call('POST', '/api/me/photo', { image: 'data:image/png;base64,PHNjcmlwdD4=' }, t)).status).toBe(400)
    expect((await call('POST', '/api/me/photo', { image: null }, t)).data.photo_key).toBeNull()
  })

  it('lets a club admin remove a member photo', async () => {
    const { owner } = await newClub()
    await op(owner, 'updateClub', { listed: true })
    const t = await account('pic_player')
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    await call('POST', '/api/me/photo', { image: `data:image/png;base64,${png}` }, t)
    await call('POST', '/api/clubs/sunset-smash/join', {}, t)
    const jr = (await state(owner)).join_requests[0]
    expect(jr.photo_key).toMatch(/^[a-f0-9]{32}$/)
    expect((await op(owner, 'decideJoin', { id: jr.id, approve: true })).ok).toBe(true)
    const pl = ((await state(owner)).players as { id: string; photo_key: string | null; has_account: number }[]).find(p => p.has_account)!
    expect(pl.photo_key).toMatch(/^[a-f0-9]{32}$/)
    const r = await op(owner, 'removePlayerPhoto', { id: pl.id })
    expect(r.data).toEqual({ id: pl.id, removed: true })
    expect(((await state(owner)).players as { id: string; photo_key: string | null }[]).find(p => p.id === pl.id)!.photo_key).toBeNull()
  })

  it('shows only clubs that turned on search, and handles join requests', async () => {
    const { owner } = await newClub()
    expect((await call('GET', '/api/clubs?q=sunset')).data).toHaveLength(0)
    await op(owner, 'updateClub', { listed: true, area: 'BGC, Taguig', about: 'Friday nights', join_policy: 'request' })
    expect((await call('GET', '/api/clubs?q=taguig')).data[0]).toMatchObject({ slug: 'sunset-smash', area: 'BGC, Taguig' })
    expect((await call('GET', '/api/clubs?q=nowhere')).data).toHaveLength(0)

    const t = await account('ana_b', {})
    await call('POST', '/api/me/profile', { gender: 'female', area: 'Pasig', level: 'beginner' }, t)
    expect((await call('POST', '/api/clubs/sunset-smash/join', { message: 'Hi!' }, t)).data.status).toBe('pending')
    expect((await call('POST', '/api/clubs/sunset-smash/enter', {}, t)).status).toBe(403)
    const st1 = await state(owner)
    expect(st1.join_requests).toHaveLength(1)
    expect(st1.join_requests[0]).toMatchObject({ area: 'Pasig', gender: 'female', message: 'Hi!' })
    expect((await op(owner, 'decideJoin', { id: st1.join_requests[0].id, approve: true })).ok).toBe(true)
    const st2 = await state(owner)
    expect(st2.players.find((p: any) => p.display_name === 'ANA_B')).toMatchObject({ gender: 'female', has_account: true })
    const enter = await call('POST', '/api/clubs/sunset-smash/enter', {}, t)
    expect(enter.data.role).toBe('player')
    const me = await state(enter.data.token)
    expect(me.me.player_id).toBeTruthy()
    expect(me.join_requests).toEqual([])
    expect(me.members).toEqual([])
    // a name change follows the player into the club
    await call('POST', '/api/me/profile', { display_name: 'Ana B.' }, t)
    expect((await state(owner)).players.some((p: any) => p.display_name === 'Ana B.')).toBe(true)
    // leaving turns the club sign-in off
    expect((await call('POST', '/api/clubs/sunset-smash/leave', {}, t)).ok).toBe(true)
    expect((await call('GET', '/api/state', undefined, enter.data.token)).status).toBe(401)
  })

  it('removes a checked-in player, guards app codes, and lets a signed-out account back in', async () => {
    const { owner } = await newClub()
    await op(owner, 'updateClub', { listed: true, join_policy: 'request' })
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    const join = async (u: string) => {
      const t = await account(u)
      await call('POST', '/api/clubs/sunset-smash/join', {}, t)
      const req = (await state(owner)).join_requests.find((r: any) => r.username === u)
      expect((await op(owner, 'decideJoin', { id: req.id, approve: true })).ok).toBe(true)
      return t
    }
    const tA = await join('dup_a'), tB = await join('keep_b')
    const st = await state(owner)
    const a = st.members.find((m: any) => m.username === 'dup_a'), b = st.members.find((m: any) => m.username === 'keep_b')
    expect((await op(owner, 'checkIn', { session_id: sid, player_id: a.player_id })).ok).toBe(true)
    // an app account's code cannot be turned off from the codes list
    const codes = (await call('GET', '/api/codes', undefined, owner)).data
    const codeB = codes.find((c: any) => c.account === 'keep_b')
    expect(codeB).toBeTruthy()
    expect((await op(owner, 'revokeAccessCode', { id: codeB.id })).error?.message).toMatch(/Players with the app/)
    // remove the duplicate account and its player, even while checked in
    expect((await op(owner, 'removeMember', { id: a.id, remove_player: true })).ok).toBe(true)
    const st2 = await state(owner)
    expect(st2.members.map((m: any) => m.username)).toEqual(['keep_b'])
    expect(st2.players.find((p: any) => p.id === a.player_id).archived_at).toBeTruthy()
    expect(st2.live.queue.find((q: any) => q.player_id === a.player_id).state).toBe('left')
    expect((await call('POST', '/api/clubs/sunset-smash/enter', {}, tA)).status).toBe(403)
    // a player removed from the roster takes their app account out too
    expect((await op(owner, 'checkIn', { session_id: sid, player_id: b.player_id })).ok).toBe(true)
    expect((await op(owner, 'archivePlayer', { id: b.player_id, archived: true })).ok).toBe(true)
    expect((await state(owner)).members).toHaveLength(0)
    // a signed-out account gets back in with Let back in
    await op(owner, 'archivePlayer', { id: b.player_id, archived: false })
    await call('POST', '/api/clubs/sunset-smash/join', {}, tB)
    const r = (await state(owner)).join_requests[0]
    await op(owner, 'decideJoin', { id: r.id, approve: true })
    const code2 = (await call('GET', '/api/codes', undefined, owner)).data.find((c: any) => c.account === 'keep_b' && !c.revoked_at)
    await env!.DB.prepare('UPDATE access_codes SET revoked_at = 1 WHERE id = ?').bind(code2.id).run()
    const m = (await state(owner)).members[0]
    expect(m.signed_out).toBe(1)
    expect((await call('POST', '/api/clubs/sunset-smash/enter', {}, tB)).status).toBe(403)
    expect((await op(owner, 'restoreMember', { id: m.id })).ok).toBe(true)
    expect((await state(owner)).members[0].signed_out).toBe(0)
    expect((await call('POST', '/api/clubs/sunset-smash/enter', {}, tB)).data.role).toBe('player')
  })

  it('joins two entries when Admin picks the account to keep by its club membership', async () => {
    const { owner } = await newClub()
    await op(owner, 'updateClub', { listed: true, join_policy: 'request' })
    const ids = await roster(owner, [['Christian', 'male', 1400]])
    const t = await account('christian_keep')
    await call('POST', '/api/clubs/sunset-smash/join', {}, t)
    const req = (await state(owner)).join_requests.find((r: any) => r.username === 'christian_keep')
    expect((await op(owner, 'decideJoin', { id: req.id, approve: true })).ok).toBe(true)
    const mem = (await state(owner)).members.find((m: any) => m.username === 'christian_keep')
    // the screen sends the membership id, as it did when this failed with "That account is not linked to either player"
    const r = await op(owner, 'mergePlayers', { keep: mem.player_id, remove: ids.Christian, account: mem.id })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    const s = await state(owner)
    expect(s.players.find((p: any) => p.id === ids.Christian).archived_at).toBeTruthy()
    expect(s.members.map((m: any) => m.username)).toEqual(['christian_keep'])
    expect((await call('POST', '/api/clubs/sunset-smash/enter', {}, t)).data.role).toBe('player')
  })

  it('lets players keep score, the other team confirm, admins fix it later, and logs each step', async () => {
    const { owner } = await newClub()
    await op(owner, 'updateClub', { listed: true, join_policy: 'request' })
    const tok: Record<string, string> = {}
    for (const n of ['pam_a', 'pat_b', 'pia_c', 'pol_d']) {
      const t = await account(n)
      await call('POST', '/api/me/profile', { gender: 'female' }, t)
      await call('POST', '/api/clubs/sunset-smash/join', {}, t)
      const jr = (await state(owner)).join_requests.find((j: any) => j.display_name === n.toUpperCase())
      expect((await op(owner, 'decideJoin', { id: jr.id, approve: true })).ok).toBe(true)
      tok[n] = (await call('POST', '/api/clubs/sunset-smash/enter', {}, t)).data.token
    }
    const sid = (await op(owner, 'createSession', { title: 'Play', court_count: 1, mode: 'balanced', format: 'open' })).data.id
    for (const p of (await state(owner)).players) expect((await op(owner, 'checkIn', { session_id: sid, player_id: p.id })).ok).toBe(true)
    const prop = await op(owner, 'generateProposal', { session_id: sid, seed: 3 })
    const court = (await state(owner)).live.courts[0]
    const mid = (await op(owner, 'assignMatch', { proposal_id: prop.data.id, session_court_id: court.id })).data.id
    const mps = (await state(owner)).live.match_players
    const pid: Record<string, string> = {}
    for (const n of Object.keys(tok)) pid[n] = (await state(tok[n])).me.player_id
    const on = (team: 'A' | 'B') => Object.keys(tok).filter(n => mps.find((x: any) => x.player_id === pid[n]).team === team)
    const [a1, a2] = on('A'), [b1] = on('B')

    // a player in the game taps points; scorer access is not needed
    let v = 0
    v = (await op(tok[b1], 'recordScore', { match_id: mid, team: 'B', delta: 1, expected_version: v })).data.version
    for (let i = 0; i < 11; i++) { const r = await op(tok[a1], 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v }); expect(r.ok, JSON.stringify(r)).toBe(true); v = r.data.version }
    // players save only by sending the score; the same team cannot confirm its own score
    expect((await op(tok[a1], 'finalizeMatch', { match_id: mid, expected_version: v })).error?.code).toBe('PH_FORBIDDEN')
    const sent = await op(tok[a1], 'submitScore', { match_id: mid, expected_version: v })
    expect(sent.ok, JSON.stringify(sent)).toBe(true)
    expect((await state(owner)).live.session.config.claims[mid]).toMatchObject({ team: 'A', score_a: 11, score_b: 1 })
    expect((await op(tok[a2], 'confirmScore', { match_id: mid })).error?.code).toBe('PH_FORBIDDEN')
    // the other team says it is wrong; the score is fixed and sent again
    expect((await op(tok[b1], 'rejectScore', { match_id: mid })).ok).toBe(true)
    expect((await op(tok[b1], 'confirmScore', { match_id: mid })).error?.code).toBe('PH_STALE')
    v = (await state(owner)).live.matches[0].version
    v = (await op(tok[b1], 'recordScore', { match_id: mid, team: 'A', delta: -1, expected_version: v })).data.version
    v = (await op(tok[b1], 'recordScore', { match_id: mid, team: 'B', delta: 1, expected_version: v })).data.version
    v = (await op(tok[a2], 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).data.version
    v = (await op(tok[a2], 'submitScore', { match_id: mid, expected_version: v })).data.version
    const conf = await op(tok[b1], 'confirmScore', { match_id: mid })
    expect(conf.ok, JSON.stringify(conf)).toBe(true)
    expect(conf.data).toMatchObject({ winning_team: 'A', score_a: 11, score_b: 2 })
    // locked: no more points, and players cannot fix it
    expect((await op(tok[a1], 'recordScore', { match_id: mid, team: 'A', delta: -1, expected_version: v + 1 })).ok).toBe(false)
    expect((await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: -1, expected_version: v + 1 })).error?.code).toBe('PH_CONFLICT')
    expect((await op(tok[b1], 'correctResult', { match_id: mid, score_a: 9, score_b: 11, reason: 'wrong side' })).error?.code).toBe('PH_FORBIDDEN')
    // stars come from the saved replay; read twice so the second read uses it
    const teamOf = (id: string) => mps.find((x: any) => x.player_id === id).team
    for (let i = 0; i < 2; i++) for (const p of (await state(owner)).players) {
      expect(p.ranked_games).toBe(1)
      expect(p.star.stars).toBe(teamOf(p.id) === 'A' ? 1 : 0)
    }
    const saved = await env.DB.prepare('SELECT seq, built_seq FROM star_cache').first<{ seq: number; built_seq: number }>()
    expect(saved && saved.built_seq === saved.seq).toBe(true)
    // an admin fixes it: the winner flips and ratings move to match the new result
    const before = Object.fromEntries((await state(owner)).players.map((p: any) => [p.id, p.current_rating]))
    const fix = await op(owner, 'correctResult', { match_id: mid, score_a: 9, score_b: 11, reason: 'Teams were swapped' })
    expect(fix.ok, JSON.stringify(fix)).toBe(true)
    const after = (await state(owner)).players
    for (const p of after) {
      const won = mps.find((x: any) => x.player_id === p.id).team === 'B'
      expect(won ? p.current_rating > before[p.id] : p.current_rating < before[p.id]).toBe(true)
    }
    const res = await call('GET', '/api/results', undefined, owner)
    expect(res.data.matches[0]).toMatchObject({ score_a: 9, score_b: 11, winning_team: 'B' })
    // the fix resets the saved stars, so they follow the new winner
    for (const p of after) {
      expect(p.star.stars).toBe(teamOf(p.id) === 'B' ? 1 : 0)
      expect(p.ranked_wins).toBe(teamOf(p.id) === 'B' ? 1 : 0)
    }
    const log = (await call('GET', '/api/audit', undefined, owner)).data.map((x: any) => x.action)
    for (const a of ['score.submit', 'score.reject', 'score.final', 'score.correct']) expect(log).toContain(a)

    // a club can turn player scoring off
    expect((await op(owner, 'updateSettings', { settings: { player_scoring: 0 } })).ok).toBe(true)
    const p2 = await op(owner, 'generateProposal', { session_id: sid, seed: 4 })
    const m2 = (await op(owner, 'assignMatch', { proposal_id: p2.data.id, session_court_id: court.id })).data.id
    expect((await op(tok[a1], 'recordScore', { match_id: m2, team: 'A', delta: 1, expected_version: 0 })).error?.code).toBe('PH_FORBIDDEN')
  })

  it('starts every new player as a Beginner, and shows their place in each club', async () => {
    const { owner } = await newClub()
    await op(owner, 'updateClub', { listed: true, join_policy: 'request' })
    const t = await account('nina_n')
    expect((await call('POST', '/api/me/profile', { level: 'advanced', gender: 'female' }, t)).data.level).toBe('beginner')
    await call('POST', '/api/clubs/sunset-smash/join', {}, t)
    const jr = (await state(owner)).join_requests[0]
    const me = (await op(owner, 'decideJoin', { id: jr.id, approve: true })).data.player_id
    expect((await state(owner)).players.find((x: any) => x.id === me).current_rating).toBe(1200)
    // no ranked game yet, so no place
    expect((await call('GET', '/api/me', undefined, t)).data.clubs[0]).toMatchObject({ place: null, ranked_games: 0, min_games: 10 })
    const ids = await roster(owner, [['B2', 'female', 1200], ['B3', 'female', 1200], ['B4', 'female', 1200], ['B5', 'female', 1100]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const id of [me, ids.B2, ids.B3, ids.B4]) await op(owner, 'checkIn', { session_id: sid, player_id: id })
    const court = (await state(owner)).live.courts[0].id
    const pr = await op(owner, 'manualProposal', { session_id: sid, team_a: [me, ids.B2], team_b: [ids.B3, ids.B4], reason: 'Test game' })
    const m = await op(owner, 'assignMatch', { proposal_id: pr.data.id, session_court_id: court })
    let v = 0
    for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: m.data.id, team: 'A', delta: 1, expected_version: v })).data.version
    expect((await op(owner, 'finalizeMatch', { match_id: m.data.id, expected_version: v })).ok).toBe(true)
    const c = (await call('GET', '/api/me', undefined, t)).data.clubs[0]
    // four players have a ranked game; B5 has none, so is not counted. Nina and her partner won with the same rating, so both are 1st
    expect(c.field).toBe(4)
    expect(c.place).toBe(1)
    expect(c.ranked_games).toBe(1)
  })

  it('runs a club chat: players and admins post, writers and admins remove, and a club can turn it off', async () => {
    const { owner } = await newClub()
    await op(owner, 'updateClub', { listed: true, join_policy: 'request' })
    const t = await account('chat_c')
    await call('POST', '/api/clubs/sunset-smash/join', {}, t)
    await op(owner, 'decideJoin', { id: (await state(owner)).join_requests[0].id, approve: true })
    const pt = (await call('POST', '/api/clubs/sunset-smash/enter', {}, t)).data.token
    const m1 = await call('POST', '/api/chat', { body: '  Who is playing tonight?  ' }, pt)
    expect(m1.data).toMatchObject({ author: 'CHAT_C', body: 'Who is playing tonight?', mine: true })
    expect((await call('POST', '/api/chat', { body: '   ' }, pt)).status).toBe(400)
    expect((await call('POST', '/api/chat', { body: 'x'.repeat(501) }, pt)).status).toBe(400)
    const m2 = await call('POST', '/api/chat', { body: 'Courts open at 6.' }, owner)
    const sync = await call('GET', '/api/sync', undefined, pt)
    expect(sync.data.chat).toBeGreaterThan(0)
    const list = await call('GET', '/api/chat', undefined, pt)
    expect(list.data.messages.map((x: any) => [x.body, x.mine])).toEqual([['Who is playing tonight?', true], ['Courts open at 6.', false]])
    expect(list.data.can_moderate).toBe(false)
    // a player cannot remove someone else's message; the admin can, and it is logged
    expect((await call('POST', '/api/chat/delete', { id: m2.data.id }, pt)).status).toBe(403)
    expect((await call('POST', '/api/chat/delete', { id: m1.data.id }, owner)).ok).toBe(true)
    expect((await call('GET', '/api/chat', undefined, pt)).data.messages).toHaveLength(1)
    expect((await call('GET', '/api/audit', undefined, owner)).data.some((x: any) => x.action === 'chat.remove')).toBe(true)
    // the fast poll returns only what is newer than the last message seen, plus the marker
    const since = list.data.messages[list.data.messages.length - 1].created_at
    const m3 = await call('POST', '/api/chat', { body: 'See you there' }, owner)
    const fresh = await call('GET', `/api/chat?after=${since}`, undefined, pt)
    expect(fresh.data.messages.map((x: any) => x.id)).toContain(m3.data.id)
    expect(fresh.data.messages.every((x: any) => x.created_at >= since)).toBe(true)
    expect(fresh.data.mark).toBeGreaterThanOrEqual(m3.data.created_at)
    // quick back and forth is fine; only a flood is stopped
    for (let i = 0; i < 29; i++) expect((await call('POST', '/api/chat', { body: `msg ${i}` }, pt)).ok).toBe(true)
    expect((await call('POST', '/api/chat', { body: 'one more' }, pt)).ok).toBe(false)
    await op(owner, 'updateSettings', { settings: { chat_on: 0 } })
    expect((await call('GET', '/api/chat', undefined, pt)).status).toBe(403)
  })

  it('lets a player delete their own account and keeps their games under Former player', async () => {
    const { owner } = await newClub()
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    const key = (await op(owner, 'checkinLink', { session_id: sid })).data.key
    const t = await account('leaving_player')
    const c = await call('POST', '/api/clubs/sunset-smash/checkin', { key }, t)
    expect(c.ok).toBe(true)
    const clubToken = c.data.auth.token
    const before = await state(owner)
    const pid = before.members[0].player_id
    expect((await call('POST', '/api/me/delete', { password: 'wrong-password' }, t)).status).toBe(400)
    expect((await call('POST', '/api/me/delete', { password: 'pickle-pass-1' }, t)).ok).toBe(true)
    expect((await call('GET', '/api/me', undefined, t)).status).toBe(401)
    expect((await call('GET', '/api/state', undefined, clubToken)).status).toBe(401)
    expect((await call('POST', '/api/me/signin', { username: 'leaving_player', password: 'pickle-pass-1' })).ok).toBe(false)
    const after = await state(owner)
    expect(after.members).toHaveLength(0)
    const p = after.players.find((x: any) => x.id === pid)
    expect(p).toMatchObject({ display_name: 'Former player' })
    expect(p.archived_at).toBeTruthy()
    expect(JSON.stringify(after)).not.toMatch(/LEAVING_PLAYER/)
    expect(after.live.queue.find((q: any) => q.player_id === pid)?.state).toBe('left')
  })

  it('adds a player to the queue straight from the QR code, and only with the current code', async () => {
    const { owner } = await newClub()
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    const key = (await op(owner, 'checkinLink', { session_id: sid })).data.key
    expect(key).toMatch(/^[a-z0-9]{12}$/)
    // the short QR link finds the club, and a wrong code finds nothing
    expect((await call('GET', `/api/checkin/${key}`)).data).toEqual({ slug: 'sunset-smash' })
    expect((await call('GET', `/api/checkin/${'a'.repeat(12)}`)).status).toBe(404)
    const t = await account('qr_player')
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key: 'f'.repeat(32) }, t)).status).toBe(403)
    const c = await call('POST', '/api/clubs/sunset-smash/checkin', { key }, t)
    expect(c.ok, JSON.stringify(c)).toBe(true)
    expect(c.data).toMatchObject({ state: 'waiting', ahead: 0 })
    const ps = await state(c.data.auth.token)
    expect(ps.live.session.checkin_key).toBeUndefined()
    const pid = ps.me.player_id
    expect(ps.live.queue.some((q: any) => q.player_id === pid)).toBe(true)
    // the player can rest and leave on their own, but not check anyone else in
    expect((await op(c.data.auth.token, 'setResting', { session_id: sid, player_id: pid, resting: true })).ok).toBe(true)
    expect((await op(c.data.auth.token, 'checkOut', { session_id: sid, player_id: pid })).ok).toBe(true)
    const other = await roster(owner, [['Walk-in', 'male', 1400]])
    expect((await op(c.data.auth.token, 'checkIn', { session_id: sid, player_id: other['Walk-in'], checkin_key: key })).status).toBe(403)
    expect((await op(c.data.auth.token, 'checkIn', { session_id: sid, player_id: pid })).status).toBe(403)
    // a renewed code stops the old one
    await op(owner, 'checkinLink', { session_id: sid, renew: true })
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key }, t)).status).toBe(403)
    expect((await call('GET', `/api/checkin/${key}`)).status).toBe(404)
  })

  it('lets the club pick one fixed QR code that checks players into whichever session is on', async () => {
    const { owner } = await newClub()
    const scorer = await signIn((await op(owner, 'createAccessCode', { label: 'Desk', role: 'scorer' })).data.code)
    const club = (await op(scorer, 'clubCheckinLink', {})).data.key
    expect(club).toMatch(/^[a-z0-9]{12}$/)
    expect((await op(scorer, 'clubCheckinLink', {})).data.key).toBe(club)
    // the club code stays secret: it is not in the club state, and only admins pick the kind of code or make a new one
    const st0 = await state(owner)
    expect(JSON.stringify(st0)).not.toContain(club)
    expect(st0.settings.checkin_fixed).toBe(0)
    expect((await op(scorer, 'clubCheckinLink', { renew: true })).status).toBe(403)
    expect((await op(scorer, 'updateSettings', { settings: { checkin_fixed: 1 } })).status).toBe(403)
    // while the club uses a new code for each session, the club code does nothing
    const t = await account('fixed_qr')
    expect((await call('GET', `/api/checkin/${club}`)).status).toBe(404)
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key: club }, t)).status).toBe(403)

    expect((await op(owner, 'updateSettings', { settings: { checkin_fixed: 1 } })).ok).toBe(true)
    expect((await state(owner)).settings.checkin_fixed).toBe(1)
    // no session on: the link still finds the club, and check-in says kindly that no game is on
    expect((await call('GET', `/api/checkin/${club}`)).data).toEqual({ slug: 'sunset-smash' })
    const none = await call('POST', '/api/clubs/sunset-smash/checkin', { key: club }, t)
    expect(none.status).toBe(422)
    expect(none.error!.message).toMatch(/No game is on at Sunset Smash right now/)

    // the same printed code works for the first session, and for the next one
    const s1 = (await op(owner, 'createSession', { court_count: 1 })).data.id
    const c1 = await call('POST', '/api/clubs/sunset-smash/checkin', { key: club }, t)
    expect(c1.ok, JSON.stringify(c1)).toBe(true)
    expect(c1.data).toMatchObject({ state: 'waiting', ahead: 0 })
    const pid = (await state(c1.data.auth.token)).me.player_id
    expect((await state(owner)).live.queue.some((q: any) => q.player_id === pid)).toBe(true)
    // the session's own code still works too, so links already sent keep working
    const own = (await op(owner, 'checkinLink', { session_id: s1 })).data.key
    const t2 = await account('session_qr')
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key: own }, t2)).ok).toBe(true)
    // a club code does not work at another club
    expect((await call('POST', '/api/setup', { name: 'Other Court', slug: 'other-court', owner_label: 'Ana' }, undefined, '198.51.100.9')).status).toBe(201)
    expect((await call('POST', '/api/clubs/other-court/checkin', { key: club }, t)).status).toBe(403)
    expect((await op(owner, 'closeSession', { session_id: s1, request_id: 'close-s1-xxxx' })).ok).toBe(true)
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key: club }, t)).status).toBe(422)
    const s2 = (await op(owner, 'createSession', { court_count: 1 })).data.id
    const c2 = await call('POST', '/api/clubs/sunset-smash/checkin', { key: club }, t)
    expect(c2.ok, JSON.stringify(c2)).toBe(true)
    expect((await state(owner)).live.session.id).toBe(s2)
    expect((await state(owner)).live.queue.some((q: any) => q.player_id === pid)).toBe(true)

    // a new club code stops the printed one
    const fresh = (await op(owner, 'clubCheckinLink', { renew: true })).data.key
    expect(fresh).not.toBe(club)
    expect((await call('GET', `/api/checkin/${club}`)).status).toBe(404)
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key: club }, t)).status).toBe(403)
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key: fresh }, t)).ok).toBe(true)
    // back to a new code each session: the club code stops, the session code works
    expect((await op(owner, 'updateSettings', { settings: { checkin_fixed: 0 } })).ok).toBe(true)
    expect((await call('GET', `/api/checkin/${fresh}`)).status).toBe(404)
    const own2 = (await op(owner, 'checkinLink', { session_id: s2 })).data.key
    expect((await call('GET', `/api/checkin/${own2}`)).data).toEqual({ slug: 'sunset-smash' })
    // turning it on again brings back the same club code, so a printed copy works again
    expect((await op(owner, 'updateSettings', { settings: { checkin_fixed: 1 } })).ok).toBe(true)
    expect((await call('GET', `/api/checkin/${fresh}`)).data).toEqual({ slug: 'sunset-smash' })
  })

  it('asks "Is this you?" at the QR code when the club already has the name, and links the old player', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Nikki Baclayo', 'female', 1218], ['Other Person', 'male', 1400]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    const key = (await op(owner, 'checkinLink', { session_id: sid })).data.key
    const t = (await call('POST', '/api/me/signup', { username: 'nikki_b', password: 'pickle-pass-1', display_name: 'nikki baclayo' })).data.token
    const ask = await call('POST', '/api/clubs/sunset-smash/checkin', { key }, t)
    expect(ask.ok, JSON.stringify(ask)).toBe(true)
    expect(ask.data.pick.map((p: any) => p.display_name)).toEqual(['Nikki Baclayo'])
    expect(ask.data.pick[0]).toMatchObject({ id: ids['Nikki Baclayo'], rating: 1218, exact: true })
    // nothing is made until the person answers
    expect((await state(owner)).players).toHaveLength(2)
    // a player whose name does not match is refused
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key, player_id: ids['Other Person'] }, t)).status).toBe(409)
    const c = await call('POST', '/api/clubs/sunset-smash/checkin', { key, player_id: ids['Nikki Baclayo'] }, t)
    expect(c.ok, JSON.stringify(c)).toBe(true)
    expect(c.data.state).toBe('waiting')
    const s = await state(owner)
    expect(s.players.filter((p: any) => !p.archived_at)).toHaveLength(2)
    expect(s.members[0].player_id).toBe(ids['Nikki Baclayo'])
    expect(s.live.queue.filter((q: any) => q.state !== 'left').map((q: any) => q.player_id)).toEqual([ids['Nikki Baclayo']])
    // scanning again just says she is here
    const again = await call('POST', '/api/clubs/sunset-smash/checkin', { key }, t)
    expect(again.data.pick).toBeUndefined()
    expect((await state(owner)).players).toHaveLength(2)
  })

  it('makes a new player at the QR code when the person says "I am new", starting at Beginner', async () => {
    const { owner } = await newClub()
    await roster(owner, [['Nikki Baclayo', 'female', 1218]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    const key = (await op(owner, 'checkinLink', { session_id: sid })).data.key
    const t = (await call('POST', '/api/me/signup', { username: 'nikki_two', password: 'pickle-pass-1', display_name: 'Nikki Baclayo' })).data.token
    expect((await call('POST', '/api/clubs/sunset-smash/checkin', { key }, t)).data.pick).toHaveLength(1)
    const c = await call('POST', '/api/clubs/sunset-smash/checkin', { key, new: true }, t)
    expect(c.ok, JSON.stringify(c)).toBe(true)
    const s = await state(owner)
    expect(s.players).toHaveLength(2)
    expect(s.players.find((p: any) => p.id === s.members[0].player_id).current_rating).toBe(1200)
  })

  it('schedules games with dates, takes RSVPs up to the limit, and starts or cancels them', async () => {
    const { owner } = await newClub()
    const at = Date.now() + 2 * 864e5
    const g = await op(owner, 'scheduleSession', { title: 'Saturday social', scheduled_at: at, planned_end: at + 3 * 3_600_000, location: 'Court A, BGC', capacity: 4, court_count: 1 })
    expect(g.ok, JSON.stringify(g)).toBe(true)
    expect((await op(owner, 'scheduleSession', { scheduled_at: Date.now() - 864e5 })).status).toBe(400)
    await op(owner, 'updateClub', { join_policy: 'open', listed: true })
    const toks = [] as string[]
    for (const n of ['r_one', 'r_two', 'r_three', 'r_four', 'r_five']) { const t = await account(n, {}, `192.0.2.${toks.length + 60}`); toks.push(t); expect((await call('POST', '/api/clubs/sunset-smash/join', {}, t)).data.status).toBe('approved') }
    for (const t of toks.slice(0, 4)) expect((await call('POST', '/api/clubs/sunset-smash/rsvp', { session_id: g.data.id, going: true }, t)).ok).toBe(true)
    expect((await call('POST', '/api/clubs/sunset-smash/rsvp', { session_id: g.data.id, going: true }, toks[4])).error?.code).toBe('PH_CONFLICT')
    const pub = await call('GET', '/api/clubs/sunset-smash', undefined, toks[0])
    expect(pub.data.upcoming[0]).toMatchObject({ title: 'Saturday social', going_count: 4, i_am_going: true, location: 'Court A, BGC' })
    expect((await call('GET', '/api/me', undefined, toks[0])).data.upcoming).toHaveLength(1)
    const st1 = await state(owner)
    expect(st1.schedule[0].going).toHaveLength(4)
    expect(st1.live).toBeNull()
    expect((await op(owner, 'startScheduled', { session_id: g.data.id })).ok).toBe(true)
    const st2 = await state(owner)
    expect(st2.live.session.id).toBe(g.data.id)
    expect(st2.live.session.checkin_key).toMatch(/^[a-z0-9]{12}$/)
    expect(st2.schedule).toHaveLength(0)
    const g2 = await op(owner, 'scheduleSession', { scheduled_at: at + 864e5 })
    expect((await op(owner, 'cancelScheduled', { session_id: g2.data.id })).ok).toBe(true)
    expect((await state(owner)).schedule).toHaveLength(0)
  })

  it('lists live and upcoming games on the main page only for clubs in search', async () => {
    const { owner } = await newClub()
    const at = Date.now() + 864e5
    await op(owner, 'scheduleSession', { title: 'Sunday social', scheduled_at: at, location: 'Court B', capacity: 8 })
    const sid = (await op(owner, 'createSession', { court_count: 2 })).data.id
    expect((await call('GET', '/api/games')).data).toEqual({ live: [], upcoming: [] })
    await op(owner, 'updateClub', { listed: true, area: 'Makati' })
    const g = (await call('GET', '/api/games')).data
    expect(g.upcoming).toHaveLength(1)
    expect(g.upcoming[0]).toMatchObject({ slug: 'sunset-smash', title: 'Sunday social', location: 'Court B', capacity: 8, going_count: 0 })
    expect(g.live).toHaveLength(1)
    expect(g.live[0]).toMatchObject({ session_id: sid, slug: 'sunset-smash', area: 'Makati', courts: 2, board: false, matches: [] })
    expect(JSON.stringify(g)).not.toMatch(/checkin_key|display_name/)
  })

  it('hides a club that is not in search from people outside it', async () => {
    await newClub()
    const r = await call('GET', '/api/clubs/sunset-smash')
    expect(r.data).toMatchObject({ name: 'Sunset Smash', listed: false, about: null, upcoming: [] })
    expect((await call('GET', '/api/clubs/no-such-club')).status).toBe(404)
  })

  it('lets people with the invite link see an unlisted club and ask to join, and the owner says yes first', async () => {
    const { owner } = await newClub()
    const at = Date.now() + 3 * 864e5
    const g = await op(owner, 'scheduleSession', { title: 'Open play', scheduled_at: at, location: 'Ladgaron Gym', capacity: 40, court_count: 2 })
    expect(g.ok).toBe(true)
    const t0 = await account('plain_player', {}, '192.0.2.90')
    const inv = await op(owner, 'inviteLink', {})
    expect(inv.ok, JSON.stringify(inv)).toBe(true)
    const key = inv.data.key as string
    expect(key).toMatch(/^[a-z0-9]{12}$/)
    expect((await op(owner, 'inviteLink', {})).data.key).toBe(key)
    // the key never shows in club state or settings
    expect(JSON.stringify(await state(owner))).not.toContain(key)
    // a settings change keeps the invite link working
    expect((await op(owner, 'updateSettings', { settings: { lookahead: 3 } })).ok).toBe(true)

    const shown = await call('GET', `/api/clubs/sunset-smash?i=${key}`)
    expect(shown.data).toMatchObject({ invited: true, listed: false })
    expect(shown.data.upcoming.map((u: { title: string }) => u.title)).toEqual(['Open play'])
    expect((await call('GET', '/api/clubs/sunset-smash?i=wrongkey00000')).data).toMatchObject({ invited: false, upcoming: [] })

    // the link only shows the club: joining still waits for the owner's yes, and nobody can say they are going before it
    expect((await call('POST', '/api/clubs/sunset-smash/join', { invite: key, message: 'I will play on Sunday' }, t0)).data.status).toBe('pending')
    expect((await call('POST', '/api/clubs/sunset-smash/rsvp', { session_id: g.data.id, going: true }, t0)).ok).toBe(false)
    const st1 = await state(owner)
    expect(st1.join_requests).toHaveLength(1)
    expect(st1.join_requests[0]).toMatchObject({ message: 'I will play on Sunday' })
    expect((await op(owner, 'decideJoin', { id: st1.join_requests[0].id, approve: true })).ok).toBe(true)
    expect((await call('POST', '/api/clubs/sunset-smash/rsvp', { session_id: g.data.id, going: true }, t0)).ok).toBe(true)

    // a new link stops the old one from showing the club; the player who joined stays in
    const renewed = (await op(owner, 'inviteLink', { renew: true })).data.key as string
    expect(renewed).not.toBe(key)
    expect((await call('GET', `/api/clubs/sunset-smash?i=${key}`)).data).toMatchObject({ invited: false, upcoming: [] })
    expect((await call('GET', `/api/clubs/sunset-smash?i=${renewed}`)).data).toMatchObject({ invited: true })
    expect((await call('GET', '/api/clubs/sunset-smash', undefined, t0)).data.my_status).toBe('approved')
  })

  it('lets a new account claim a player the club added by hand, only with the admin\'s yes', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Michelle Lareza', 'female', 1200], ['Jair Ligaya', 'male', 1300]])
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    await op(owner, 'checkIn', { session_id: sid, player_id: ids['Michelle Lareza'] })
    await op(owner, 'updateClub', { join_policy: 'open' })
    const key = (await op(owner, 'inviteLink', {})).data.key as string
    const t = await account('mich_l', { display_name: 'Mich' }, '192.0.2.120')
    const t2 = await account('faker', {}, '192.0.2.121')

    // the names need the invite link, and list only players with no account
    expect((await call('GET', '/api/clubs/sunset-smash/names', undefined, t)).status).toBe(403)
    const names = (await call('GET', `/api/clubs/sunset-smash/names?i=${key}`, undefined, t)).data
    expect(names.map((n: any) => n.display_name)).toEqual(['Jair Ligaya', 'Michelle Lareza'])

    // a claim waits for the admin even in an open club, and a bad id is refused
    expect((await call('POST', '/api/clubs/sunset-smash/join', { invite: key, player_id: 'f'.repeat(32) }, t)).status).toBe(409)
    expect((await call('POST', '/api/clubs/sunset-smash/join', { invite: key, player_id: ids['Michelle Lareza'] }, t)).data.status).toBe('pending')
    expect((await call('GET', '/api/clubs/sunset-smash', undefined, t)).data).toMatchObject({ my_status: 'pending', my_claim: 'Michelle Lareza' })
    expect((await call('POST', '/api/clubs/sunset-smash/join', { invite: key, player_id: ids['Michelle Lareza'] }, t2)).data.status).toBe('pending')
    const reqs = (await state(owner)).join_requests
    expect(reqs.map((r: any) => r.claim_name)).toEqual(['Michelle Lareza', 'Michelle Lareza'])
    expect(reqs[0]).toMatchObject({ claim_id: ids['Michelle Lareza'], claim_rating: 1200 })

    // the yes links the account to the same player: no second player, same rating, still in the queue
    expect((await op(owner, 'decideJoin', { id: reqs[0].id, approve: true })).ok).toBe(true)
    const after = await state(owner)
    expect(after.players.filter((p: any) => /Michelle|MICH|Mich/.test(p.display_name))).toHaveLength(1)
    expect(after.players.find((p: any) => p.id === ids['Michelle Lareza'])).toMatchObject({ has_account: true, current_rating: 1200 })
    const enter = await call('POST', '/api/clubs/sunset-smash/enter', {}, t)
    expect(enter.data.label).toBe('Mich')
    expect((await state(enter.data.token)).me.player_id).toBe(ids['Michelle Lareza'])
    // the second claim on the same name can no longer be approved, and the name is gone from the list
    expect((await op(owner, 'decideJoin', { id: reqs[1].id, approve: true })).status).toBe(409)
    expect((await call('GET', `/api/clubs/sunset-smash/names?i=${key}`, undefined, t2)).data.map((n: any) => n.display_name)).toEqual(['Jair Ligaya'])
    // "I'm new" in an open club joins at once with a new player
    expect((await call('POST', '/api/clubs/sunset-smash/join', { invite: key, player_id: null }, t2)).data.status).toBe('approved')
  })

  it('only lets admins make the invite link', async () => {
    const { owner } = await newClub()
    const code = await op(owner, 'createAccessCode', { label: 'Scorer', role: 'scorer' })
    expect(code.ok, JSON.stringify(code)).toBe(true)
    const scorer = await signIn(code.data.code)
    expect((await op(scorer, 'inviteLink', {})).error?.code).toBe('PH_FORBIDDEN')
  })
})

describe('site admin', () => {
  it('lets only the site owner see, change, open and delete clubs and accounts', async () => {
    const { SITE_ADMINS } = await import('@/server/util')
    const mk = async (u: string, ip: string) => (await call('POST', '/api/me/signup', { username: u, password: 'pickle-pass-1', display_name: u }, undefined, ip)).data.token as string
    const boss = await mk('boss_acct', '192.0.2.40'), joe = await mk('joe_acct', '192.0.2.41')
    const bossId = (await call('GET', '/api/me', undefined, boss)).data.member.id as string
    expect((await call('GET', '/api/site', undefined, joe)).error?.code).toBe('PH_FORBIDDEN')
    expect((await call('GET', '/api/site', undefined, boss)).error?.code).toBe('PH_FORBIDDEN')
    SITE_ADMINS.add(bossId)
    try {
      expect((await call('GET', '/api/me', undefined, boss)).data.site_admin).toBe(true)
      expect((await call('GET', '/api/me', undefined, joe)).data.site_admin).toBe(false)
      await newClub()
      const made = await call('POST', '/api/site/clubs', { name: 'Beach Club', slug: 'beach-club' }, boss)
      expect(made.status, JSON.stringify(made)).toBe(201)
      let all = (await call('GET', '/api/site', undefined, boss)).data
      expect(all.clubs.map((c: any) => c.slug)).toEqual(['beach-club', 'sunset-smash'])
      expect(all.members.find((m: any) => m.username === 'boss_acct').me).toBe(true)
      const sunset = all.clubs.find((c: any) => c.slug === 'sunset-smash')

      // open a club as its owner and work in it
      const entered = await call('POST', `/api/site/clubs/${sunset.id}/enter`, {}, boss)
      expect(entered.data.role).toBe('owner')
      expect((await op(entered.data.token, 'registerPlayer', { display_name: 'Lia', gender: 'female', rating: 1200 })).ok).toBe(true)
      const again = await call('POST', `/api/site/clubs/${sunset.id}/enter`, {}, boss)
      expect(again.ok).toBe(true)
      const codes = (await call('GET', '/api/codes', undefined, again.data.token)).data as any[]
      expect(codes.filter(c => c.label === 'Site admin')).toHaveLength(1)

      // edit
      expect((await call('POST', `/api/site/clubs/${sunset.id}`, { name: 'Sunset Smash PH', slug: 'beach-club' }, boss)).error?.code).toBe('PH_CONFLICT')
      expect((await call('POST', `/api/site/clubs/${sunset.id}`, { name: 'Sunset Smash PH', area: 'Claver', listed: true }, boss)).ok).toBe(true)
      expect((await call('POST', '/api/site/members', { username: 'new_one', display_name: 'New One', password: 'new-pass-123' }, boss)).status).toBe(201)
      const joeId = all.members.find((m: any) => m.username === 'joe_acct').id
      expect((await call('POST', `/api/site/members/${joeId}`, { display_name: 'Joseph', password: 'reset-pass-9' }, boss)).ok).toBe(true)
      expect((await call('GET', '/api/me', undefined, joe)).error?.code).toBe('PH_AUTH')
      expect((await call('POST', '/api/me/signin', { username: 'joe_acct', password: 'reset-pass-9' })).ok).toBe(true)

      // deletes need the name typed out
      expect((await call('POST', `/api/site/members/${joeId}/delete`, { confirm: 'joe' }, boss)).status).toBe(400)
      expect((await call('POST', `/api/site/members/${joeId}/delete`, { confirm: 'joe_acct' }, boss)).ok).toBe(true)
      expect((await call('POST', `/api/site/members/${bossId}/delete`, { confirm: 'boss_acct' }, boss)).error?.code).toBe('PH_FORBIDDEN')
      expect((await call('POST', `/api/site/clubs/${sunset.id}/delete`, { confirm: 'nope' }, boss)).status).toBe(400)
      expect((await call('POST', `/api/site/clubs/${sunset.id}/delete`, { confirm: 'sunset-smash' }, boss)).ok).toBe(true)
      expect((await call('GET', '/api/state', undefined, again.data.token)).error?.code).toBe('PH_AUTH')
      all = (await call('GET', '/api/site', undefined, boss)).data
      expect(all.clubs.map((c: any) => c.slug)).toEqual(['beach-club'])
      expect(all.members.map((m: any) => m.username).sort()).toEqual(['boss_acct', 'new_one'])
    } finally { SITE_ADMINS.delete(bossId) }
  })
})

describe('always pair', () => {
  it('keeps a pair on one team, brings the partner along, and can be undone', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Ana', 'female', 1500], ['Ben', 'male', 1500], ['Cai', 'male', 1500], ['Dee', 'female', 1500], ['Eli', 'male', 1500], ['Fay', 'female', 1500]])
    const sid = (await op(owner, 'createSession', { title: 'Pairs night', court_count: 2, mode: 'balanced', format: 'open' })).data.id
    for (const n of ['Ana', 'Ben', 'Cai', 'Dee', 'Eli', 'Fay']) expect((await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })).ok).toBe(true)
    // Ana is first in line and Fay is last: Fay comes along and plays on Ana's team
    expect((await op(owner, 'setPair', { session_id: sid, player_a: ids.Ana, player_b: ids.Fay })).ok).toBe(true)
    for (const seed of [1, 2, 3, 4, 5]) {
      const p = await op(owner, 'generateProposal', { session_id: sid, seed })
      expect(p.ok, JSON.stringify(p)).toBe(true)
      const team = [p.data.team_a, p.data.team_b].find((t: string[]) => t.includes(ids.Ana))
      expect(team).toContain(ids.Fay)
      const r = await op(owner, 'generateProposal', { session_id: sid, seed, reshuffle: true })
      expect([r.data.team_a, r.data.team_b].find((t: string[]) => t.includes(ids.Ana))).toContain(ids.Fay)
    }
    expect(pairsOf(await state(owner))).toEqual([[ids.Ana, ids.Fay].sort()])
    // pairing Ana with someone else ends her old pair; unpairing clears it
    await op(owner, 'setPair', { session_id: sid, player_a: ids.Ben, player_b: ids.Ana })
    expect(pairsOf(await state(owner))).toEqual([[ids.Ana, ids.Ben].sort()])
    await op(owner, 'setPair', { session_id: sid, player_a: ids.Ben })
    expect(pairsOf(await state(owner))).toEqual([])
    expect((await op(owner, 'setPair', { session_id: sid, player_a: ids.Ana, player_b: ids.Ana })).error?.code).toBe('PH_INVALID')
  })
})
const pairsOf = (s: any) => ((s.live.session.config.pairs ?? []) as string[][]).map(p => [...p].sort())

describe('change play to mid-session', () => {
  it('changes new games and the game on court, and refuses a number the score already passed', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Ana', 'female', 1500], ['Ben', 'male', 1500], ['Cai', 'male', 1500], ['Dee', 'female', 1500]])
    const sid = (await op(owner, 'createSession', { title: 'Target night', court_count: 1, mode: 'balanced', format: 'open', target: 11 })).data.id
    for (const n of ['Ana', 'Ben', 'Cai', 'Dee']) await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })
    const p = await op(owner, 'generateProposal', { session_id: sid, seed: 1 })
    const st0 = await state(owner)
    const mid = (await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: st0.live.courts[0].id })).data.id
    let v = 0
    for (let i = 0; i < 12; i++) v = (await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).data?.version ?? v
    // 11-0 wins a game to 11 already; at 11 it cannot go lower than the score
    const sc = (await state(owner)).live.matches.find((m: any) => m.id === mid)
    expect(sc.score_a).toBe(11)
    const up = await op(owner, 'setTarget', { session_id: sid, match_id: mid, target: 15, next_games: false })
    expect(up.ok, JSON.stringify(up)).toBe(true)
    const st1 = await state(owner)
    expect(st1.live.matches.find((m: any) => m.id === mid).target_points).toBe(15)
    expect(st1.live.session.target_points).toBe(11)
    expect((await op(owner, 'setTarget', { session_id: sid, match_id: mid, target: 11 })).error?.code).toBe('PH_CONFLICT')
    // the old version is now stale on other devices
    expect((await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).error?.code).toBe('PH_STALE')
    expect((await op(owner, 'setTarget', { session_id: sid, target: 21 })).ok).toBe(true)
    expect((await state(owner)).live.session.target_points).toBe(21)
    expect((await op(owner, 'setTarget', { session_id: sid, target: 12 })).error?.code).toBe('PH_INVALID')
  })
})

describe('undo finish', () => {
  it('puts a game saved by mistake back on court and takes back its rating change', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Ana', 'female', 1500], ['Ben', 'male', 1500], ['Cai', 'male', 1500], ['Dee', 'female', 1500], ['Eli', 'male', 1500], ['Fay', 'female', 1500], ['Gus', 'male', 1500], ['Hal', 'male', 1500]])
    const sid = (await op(owner, 'createSession', { title: 'Oops night', court_count: 1, mode: 'balanced', format: 'open', target: 11 })).data.id
    for (const n of Object.keys(ids)) await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })
    const p = await op(owner, 'generateProposal', { session_id: sid, seed: 1 })
    const court = (await state(owner)).live.courts[0].id
    const mid = (await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })).data.id
    const start = Object.fromEntries((await state(owner)).players.map((x: any) => [x.id, x.current_rating]))
    let v = 0
    for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).data.version
    expect((await op(owner, 'finalizeMatch', { match_id: mid, expected_version: v })).ok).toBe(true)
    const moved = (await state(owner)).players.filter((x: any) => x.current_rating !== start[x.id])
    expect(moved.length).toBe(4)

    const r = await op(owner, 'undoFinish', { match_id: mid })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    const st1 = await state(owner)
    const m = st1.live.matches.find((x: any) => x.id === mid)
    expect(m).toMatchObject({ status: 'in_progress', score_a: 11, score_b: 0 })
    for (const x of st1.players) expect(x.current_rating).toBe(start[x.id])
    expect((await call('GET', '/api/results', undefined, owner)).data.matches.find((x: any) => x.id === mid && x.status === 'completed')).toBeFalsy()
    // the game goes on and can be saved again; then it cannot be put back once the players played again
    v = m.version
    // a point was tapped for the wrong team: take it back, then the game goes on
    v = (await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: -1, expected_version: v })).data.version
    v = (await op(owner, 'recordScore', { match_id: mid, team: 'B', delta: 1, expected_version: v })).data.version
    v = (await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).data.version
    expect((await op(owner, 'finalizeMatch', { match_id: mid, expected_version: v })).ok).toBe(true)
    expect((await op(owner, 'undoFinish', { match_id: mid })).ok).toBe(true)
    expect((await op(owner, 'undoFinish', { match_id: mid })).error?.code).toBe('PH_CONFLICT')
    v = (await state(owner)).live.matches.find((x: any) => x.id === mid).version
    expect((await op(owner, 'finalizeMatch', { match_id: mid, expected_version: v })).ok).toBe(true)
    const p2 = await op(owner, 'generateProposal', { session_id: sid, seed: 2 })
    await op(owner, 'assignMatch', { proposal_id: p2.data.id, session_court_id: court })
    expect((await op(owner, 'undoFinish', { match_id: mid })).error?.code).toBe('PH_CONFLICT')
    const log = (await call('GET', '/api/audit', undefined, owner)).data.map((x: any) => x.action)
    expect(log).toContain('match.reopen')
  })
})

describe('winners vs winners and pair up', () => {
  it('draws winners against winners, waits for a court, mixes once on request, and unpairs a player who leaves', async () => {
    const { owner } = await newClub()
    const names = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4']
    const ids = await roster(owner, names.map(n => [n, 'male', 1400] as [string, 'male', number]))
    const sid = (await op(owner, 'createSession', { court_count: 2, winners: true })).data.id
    expect((await state(owner)).live.session.config.winners).toBe(true)
    for (const n of names) await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })
    const [c1, c2] = (await state(owner)).live.courts
    const start = async (a: string[], b: string[], court: string) => {
      const p = await op(owner, 'manualProposal', { session_id: sid, team_a: a, team_b: b, reason: 'Test game' })
      return (await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })).data.id as string
    }
    const finish = async (mid: string) => {
      let v = 0
      for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v })).data.version
      expect((await op(owner, 'finalizeMatch', { match_id: mid, expected_version: v })).ok).toBe(true)
    }
    const m1 = await start([ids.A1, ids.A2], [ids.A3, ids.A4], c1.id)
    const m2 = await start([ids.B1, ids.B2], [ids.B3, ids.B4], c2.id)
    await finish(m1)
    // only court 1 has finished: the winners and losers of court 1 must wait for court 2
    const w = await op(owner, 'generateProposal', { session_id: sid })
    expect(w.error?.code).toBe('PH_WAITING')
    // Mix this once draws anyway
    expect((await op(owner, 'generateProposal', { session_id: sid, mix: true })).ok).toBe(true)
    await finish(m2)
    const p = await op(owner, 'generateProposal', { session_id: sid, seed: 7 })
    expect(p.ok, JSON.stringify(p)).toBe(true)
    const teams = [p.data.team_a, p.data.team_b].map((t: string[]) => [...t].sort().join())
    expect(teams.sort()).toEqual([[ids.A1, ids.A2].sort().join(), [ids.B1, ids.B2].sort().join()].sort())
    expect(p.data.explanation.rule).toMatch(/winners play winners/)
    // turning off "keep teams" gives the four winners new partners
    expect((await op(owner, 'updateSession', { session_id: sid, keep_teams: false })).ok).toBe(true)
    const q = await op(owner, 'generateProposal', { session_id: sid, seed: 7 })
    expect([...q.data.team_a, ...q.data.team_b].sort()).toEqual([ids.A1, ids.A2, ids.B1, ids.B2].sort())
    expect([q.data.team_a, q.data.team_b].map((t: string[]) => [...t].sort().join())).not.toContain([ids.A1, ids.A2].sort().join())
    // turning it off draws the normal way again
    expect((await op(owner, 'updateSession', { session_id: sid, winners: false })).ok).toBe(true)
    expect((await op(owner, 'generateProposal', { session_id: sid })).data.explanation.rule).not.toMatch(/winners/)
    // pair up ends when one of the two checks out
    await op(owner, 'setPair', { session_id: sid, player_a: ids.A3, player_b: ids.B3 })
    expect(pairsOf(await state(owner))).toHaveLength(1)
    expect((await op(owner, 'checkOut', { session_id: sid, player_id: ids.B3 })).ok).toBe(true)
    expect(pairsOf(await state(owner))).toEqual([])
  })
})

describe('offline saving replay', () => {
  it('takes changes kept on a phone in order, and a change sent twice counts once', async () => {
    const { owner } = await newClub()
    const names = ['O1', 'O2', 'O3', 'O4', 'O5']
    const ids = await roster(owner, names.map(n => [n, 'male', 1400] as [string, 'male', number]))
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id
    for (const n of names.slice(0, 4)) await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })
    const p = await op(owner, 'manualProposal', { session_id: sid, team_a: [ids.O1, ids.O2], team_b: [ids.O3, ids.O4], reason: 'Test game' })
    const court = (await state(owner)).live.courts[0].id
    const mid = (await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: court })).data.id
    // what the phone kept while offline: 11 points with chained versions, the finish, and a late check in
    const kept: [string, Record<string, unknown>][] = []
    for (let v = 0; v < 11; v++) kept.push(['recordScore', { match_id: mid, team: 'A', delta: 1, expected_version: v, request_id: `offline-pt-${v}` }])
    kept.push(['finalizeMatch', { match_id: mid, expected_version: 11, request_id: 'offline-finish' }])
    kept.push(['checkIn', { session_id: sid, player_id: ids.O5, request_id: 'offline-checkin' }])
    for (const [name, args] of kept) {
      const r = await op(owner, name, args)
      expect(r.ok, `${name} ${JSON.stringify(r.error)}`).toBe(true)
      if (name === 'recordScore' && args.expected_version === 4) expect((await op(owner, name, args)).ok).toBe(true) // the reply was lost, so it is sent again
    }
    const s = await state(owner)
    const m = (await call('GET', '/api/results', undefined, owner)).data.matches.find((x: any) => x.id === mid)
    expect([m.score_a, m.score_b, m.status]).toEqual([11, 0, 'completed'])
    expect(s.live.queue.find((q: any) => q.player_id === ids.O5).state).toBe('waiting')
  })
})

describe('owner links a player to an app account', () => {
  const account = async (username: string, display_name: string) => {
    const r = await call('POST', '/api/me/signup', { username, password: 'pickle-pass-1', display_name }, undefined, '192.0.2.77')
    expect(r.status, JSON.stringify(r)).toBe(201)
    return r.data.token as string
  }
  it('asks an account that never joined, links on its yes, and unlinks keeping the player', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['Junnil Yamit', 'male', 1200], ['Ana Cruz', 'female', 1200]])
    const t = await account('junnil_y', 'Junnil Yamit')
    await account('other_one', 'Someone Else')
    // only the account whose name matches comes up; another can be found by its exact username
    const found = await call('GET', `/api/accounts?player=${ids['Junnil Yamit']}`, undefined, owner)
    expect(found.data.accounts.map((a: any) => a.username)).toEqual(['junnil_y'])
    expect((await call('GET', `/api/accounts?player=${ids['Junnil Yamit']}&u=@other_one`, undefined, owner)).data.accounts[0].username).toBe('other_one')
    const member = found.data.accounts[0]
    expect(member.state).toBe('none')
    const inv = await op(owner, 'linkAccount', { player_id: ids['Junnil Yamit'], member_id: member.id })
    expect(inv.data.status).toBe('invited')
    let s = await state(owner)
    expect(s.link_invites[0]).toMatchObject({ player_id: ids['Junnil Yamit'], username: 'junnil_y' })
    expect(s.join_requests).toHaveLength(0)
    expect(s.players.find((p: any) => p.id === ids['Junnil Yamit']).has_account).toBe(false)
    // their own page asks "Is this you?"
    const me = await call('GET', '/api/me', undefined, t)
    expect(me.data.clubs[0]).toMatchObject({ status: 'pending', invite_name: 'Junnil Yamit' })
    const yes = await call('POST', '/api/clubs/sunset-smash/link', { accept: true }, t)
    expect(yes.data.status, JSON.stringify(yes)).toBe('linked')
    s = await state(owner)
    expect(s.players.find((p: any) => p.id === ids['Junnil Yamit']).has_account).toBe(true)
    expect(s.members.find((m: any) => m.username === 'junnil_y').player_id).toBe(ids['Junnil Yamit'])
    expect((await call('POST', '/api/clubs/sunset-smash/enter', {}, t)).ok).toBe(true)
    // unlink: the account leaves, the player stays on the roster
    expect((await op(owner, 'unlinkAccount', { player_id: ids['Junnil Yamit'] })).data.status).toBe('unlinked')
    s = await state(owner)
    const pl = s.players.find((p: any) => p.id === ids['Junnil Yamit'])
    expect(pl.has_account).toBe(false)
    expect(pl.archived_at).toBeNull()
    expect((await call('POST', '/api/clubs/sunset-smash/enter', {}, t)).ok).toBe(false)
  })

  it('links at once when the account already asked to join, and a no keeps it unlinked', async () => {
    const { owner } = await newClub()
    expect((await op(owner, 'updateClub', { listed: true })).ok).toBe(true)
    const ids = await roster(owner, [['Junnil Yamit', 'male', 1200], ['Ana Cruz', 'female', 1200]])
    const t = await account('junnil_y', 'Junnil Yamit')
    const t2 = await account('ana_c', 'Ana Cruz')
    expect((await call('POST', '/api/clubs/sunset-smash/join', { message: 'hi' }, t)).data.status).toBe('pending')
    const m = (await call('GET', `/api/accounts?player=${ids['Junnil Yamit']}`, undefined, owner)).data.accounts[0]
    expect(m.state).toBe('asked')
    expect((await op(owner, 'linkAccount', { player_id: ids['Junnil Yamit'], member_id: m.id })).data.status).toBe('linked')
    expect((await state(owner)).players.find((p: any) => p.id === ids['Junnil Yamit']).has_account).toBe(true)
    // Ana says no
    const a = (await call('GET', `/api/accounts?player=${ids['Ana Cruz']}`, undefined, owner)).data.accounts[0]
    expect((await op(owner, 'linkAccount', { player_id: ids['Ana Cruz'], member_id: a.id })).data.status).toBe('invited')
    // the owner cannot say yes for her
    const req = (await call('GET', '/api/state', undefined, owner)).data
    expect(req.join_requests).toHaveLength(0)
    expect((await call('POST', '/api/clubs/sunset-smash/link', { accept: false }, t2)).data.status).toBe('declined')
    const s = await state(owner)
    expect(s.players.find((p: any) => p.id === ids['Ana Cruz']).has_account).toBe(false)
    expect(s.link_invites).toHaveLength(0)
  })
})
