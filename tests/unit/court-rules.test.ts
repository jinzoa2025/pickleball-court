import { beforeEach, describe, expect, it } from 'vitest'
import { handle, type Env } from '@/server/api'
import { bandLabel, cleanRule, fitsBand, levelOf, ruleLabel } from '@/domain/courtRules'
import { finalScoreCheck } from '@/domain/scoring'
import { testDb } from '../support/sqlite'

type Res = { status: number; ok: boolean; data?: any; error?: { code: string; message: string } }
let env: Env
async function call(method: string, path: string, body?: unknown, token?: string): Promise<Res> {
  const r = await handle(new Request(`https://club.test${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }), env)
  return { status: r.status, ...(await r.json()) as { ok: boolean } }
}
const op = (token: string, name: string, args: unknown) => call('POST', `/api/op/${name}`, args, token)
const state = (t: string) => call('GET', '/api/state', undefined, t).then(r => r.data)

beforeEach(() => { env = { DB: testDb() } as Env })

async function club() {
  const s = await call('POST', '/api/setup', { name: 'Claver Courts', slug: 'claver-courts', owner_label: 'Owner' })
  const owner = (await call('POST', '/api/auth/redeem', { code: s.data.owner_code })).data.token as string
  return owner
}
async function roster(owner: string, sid: string, list: [string, 'male' | 'female', number][]) {
  const ids: Record<string, string> = {}
  for (const [n, g, r] of list) {
    const x = await op(owner, 'registerPlayer', { display_name: n, gender: g, rating: r })
    expect(x.ok, JSON.stringify(x)).toBe(true)
    ids[n] = x.data.id
    expect((await op(owner, 'checkIn', { session_id: sid, player_id: ids[n] })).ok).toBe(true)
  }
  return ids
}

describe('court rules', () => {
  it('reads levels from the hidden rating and labels rules in plain words', () => {
    const s = { rating_novice: 1300, rating_intermediate: 1400, rating_advanced: 1600 }
    expect([1150, 1299, 1300, 1450, 1600].map(r => levelOf(s, r))).toEqual(['beginner', 'beginner', 'novice', 'intermediate', 'advanced'])
    const beg = cleanRule({ max: 'beginner' })!
    expect(fitsBand(beg, s, 1250)).toBe(true)
    expect(fitsBand(beg, s, 1310)).toBe(false)
    expect(bandLabel(beg)).toBe('Beginners only')
    expect(ruleLabel(cleanRule({ format: 'womens' }))).toBe("Women's doubles")
    expect(cleanRule({ format: 'nope', min: 'beginner', max: 'advanced' })).toBeNull()
    expect(bandLabel(cleanRule({ min: 'intermediate', max: 'novice' }))).toBe('Novice to Intermediate')
  })

  it('court 1 beginners, court 2 women, court 3 men: each draw fills its own court and nothing lands on the wrong one', async () => {
    const owner = await club()
    const sid = (await op(owner, 'createSession', { court_count: 3 })).data.id as string
    const ids = await roster(owner, sid, [
      ['Bea', 'female', 1200], ['Ben', 'male', 1200], ['Bo', 'male', 1250], ['Bianca', 'female', 1220],
      ['Wendy', 'female', 1500], ['Wanda', 'female', 1450], ['Wilma', 'female', 1550], ['Win', 'female', 1600],
      ['Max', 'male', 1500], ['Mark', 'male', 1450], ['Mike', 'male', 1550], ['Mo', 'male', 1650],
    ])
    const [c1, c2, c3] = (await state(owner)).live.courts as { id: string; name: string }[]
    expect((await op(owner, 'setCourtRule', { session_court_id: c1.id, max: 'beginner' })).ok).toBe(true)
    expect((await op(owner, 'setCourtRule', { session_court_id: c2.id, format: 'womens' })).ok).toBe(true)
    expect((await op(owner, 'setCourtRule', { session_court_id: c3.id, format: 'mens' })).ok).toBe(true)
    const cfg = (await state(owner)).live.session.config
    expect(Object.keys(cfg.court_rules)).toHaveLength(3)

    // a draw for court 1 only takes beginners, in the court's open format
    const p1 = await op(owner, 'generateProposal', { session_id: sid, session_court_id: c1.id, seed: 3 })
    expect(p1.ok, JSON.stringify(p1)).toBe(true)
    expect(new Set([...p1.data.team_a, ...p1.data.team_b])).toEqual(new Set([ids.Bea, ids.Ben, ids.Bo, ids.Bianca]))
    expect(p1.data.explanation.court_id).toBe(c1.id)
    // beginners can't start on the women's court, and not on the men's court
    expect((await op(owner, 'assignMatch', { proposal_id: p1.data.id, session_court_id: c2.id })).error?.code).toBe('PH_CONFLICT')
    expect((await op(owner, 'assignMatch', { proposal_id: p1.data.id, session_court_id: c3.id })).error?.message).toMatch(/drawn for beginners only/)
    expect((await op(owner, 'assignMatch', { proposal_id: p1.data.id, session_court_id: c1.id })).ok).toBe(true)

    // with no court named, the draw picks the free court whose own four take the longest waiter
    const p2 = await op(owner, 'generateProposal', { session_id: sid, seed: 4 })
    expect(p2.ok, JSON.stringify(p2)).toBe(true)
    expect(p2.data.format).toBe('womens')
    expect(p2.data.explanation.court_id).toBe(c2.id)
    expect((await op(owner, 'assignMatch', { proposal_id: p2.data.id, session_court_id: c3.id })).error?.message).toMatch(/for Men's doubles/)
    expect((await op(owner, 'assignMatch', { proposal_id: p2.data.id, session_court_id: c2.id })).ok).toBe(true)

    const p3 = await op(owner, 'generateProposal', { session_id: sid, seed: 5 })
    expect(p3.data.format).toBe('mens')
    expect(p3.data.explanation.court_id).toBe(c3.id)
    expect(new Set([...p3.data.team_a, ...p3.data.team_b])).toEqual(new Set([ids.Max, ids.Mark, ids.Mike, ids.Mo]))
    // nobody outside the band was counted as passed over
    expect(p1.data.explanation.bypassed).toEqual([])
  })

  it('says clearly why a court cannot be filled, and the rule can be taken off', async () => {
    const owner = await club()
    const sid = (await op(owner, 'createSession', { court_count: 1 })).data.id as string
    await roster(owner, sid, [['Ana', 'female', 1200], ['Ben', 'male', 1200], ['Cy', 'male', 1500], ['Di', 'female', 1500]])
    const [c1] = (await state(owner)).live.courts
    await op(owner, 'setCourtRule', { session_court_id: c1.id, max: 'beginner' })
    const r = await op(owner, 'generateProposal', { session_id: sid })
    expect(r.error?.message).toMatch(/Court 1 \(Beginners only\): .*2 of 4 waiting fit this court/)
    expect((await op(owner, 'setCourtRule', { session_court_id: c1.id, format: null, min: null, max: null })).data.rule).toBeNull()
    expect((await op(owner, 'generateProposal', { session_id: sid })).ok).toBe(true)
  })
})

describe('typed final score', () => {
  it('checks the score against the target and win by 2', () => {
    expect(finalScoreCheck(11, 7, 11).ok).toBe(true)
    expect(finalScoreCheck(13, 11, 11).ok).toBe(true)
    expect(finalScoreCheck(11, 10, 11).ok).toBe(false)
    expect(finalScoreCheck(9, 7, 11).ok).toBe(false)
    expect(finalScoreCheck(14, 9, 11).ok).toBe(false)
    expect(finalScoreCheck(4, 15, 15).ok).toBe(true)
  })

  it('an organizer types 11-7 for a court with no scorer and the result is saved', async () => {
    const owner = await club()
    const sid = (await op(owner, 'createSession', { court_count: 1, ranked: true })).data.id as string
    await roster(owner, sid, [['Ana', 'female', 1200], ['Ben', 'male', 1200], ['Cy', 'male', 1200], ['Di', 'female', 1200]])
    const p = await op(owner, 'generateProposal', { session_id: sid })
    const [c1] = (await state(owner)).live.courts
    const m = await op(owner, 'assignMatch', { proposal_id: p.data.id, session_court_id: c1.id })
    expect((await op(owner, 'enterScore', { match_id: m.data.id, expected_version: 0, score_a: 11, score_b: 10 })).error?.code).toBe('PH_INVALID')
    expect((await op(owner, 'enterScore', { match_id: m.data.id, expected_version: 5, score_a: 11, score_b: 7 })).error?.code).toBe('PH_STALE')
    const r = await op(owner, 'enterScore', { match_id: m.data.id, expected_version: 0, score_a: 7, score_b: 11 })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    expect(r.data.winning_team).toBe('B')
    const st = await state(owner)
    const done = st.live.matches.find((x: { id: string }) => x.id === m.data.id)
    expect(done).toMatchObject({ status: 'completed', score_a: 7, score_b: 11, winning_team: 'B' })
    expect(st.live.queue.filter((q: { state: string }) => q.state === 'waiting')).toHaveLength(4)
  })
})
