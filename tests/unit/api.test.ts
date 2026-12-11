import { beforeEach, describe, expect, it } from 'vitest'
import { handle, SIGNUP_LIMITS, type Env } from '@/server/api'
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
    expect(fin.data.changes.map((c: any) => Math.abs(c.delta))).toEqual([16, 16, 16, 16])
    expect(fin.data.changes.reduce((s: number, c: any) => s + c.delta, 0)).toBe(0)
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
  it('gives the underdogs +24 for an upset and leaves casual games unrated', async () => {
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
    expect(Object.fromEntries(f.data.changes.map((c: any) => [c.player_id, c.delta]))).toEqual({ [ids.L1]: 24, [ids.L2]: 24, [ids.H1]: -24, [ids.H2]: -24 })

    const p2 = await op(owner, 'generateProposal', { session_id: sid })
    const m2 = await op(owner, 'assignMatch', { proposal_id: p2.data.id, session_court_id: court, ranked: false })
    v = 0
    for (let i = 0; i < 11; i++) v = (await op(owner, 'recordScore', { match_id: m2.data.id, team: 'B', delta: 1, expected_version: v })).data.version
    const f2 = await op(owner, 'finalizeMatch', { match_id: m2.data.id, expected_version: v })
    expect(f2.data.changes.every((c: any) => c.delta === 0)).toBe(true)
    const audit = await call('GET', '/api/audit', undefined, owner)
    expect(audit.data.some((x: any) => x.action === 'match.assign_manual' && JSON.parse(x.details).reason === 'Grudge match')).toBe(true)
  })
  it('records admin rating changes with a reason, but not during a match', async () => {
    const { owner } = await newClub()
    const ids = await roster(owner, [['A1', 'male', 1400]])
    expect((await op(owner, 'adjustRating', { player_id: ids.A1, rating: 1550, reason: 'Moved up after coach review' })).ok).toBe(true)
    const r = await call('GET', `/api/results?player=${ids.A1}`, undefined, owner)
    expect(r.data.rating_history.map((h: any) => [h.reason, h.rating_after])).toEqual([['initial', 1400], ['admin_adjustment', 1550]])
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
})
