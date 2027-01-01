import { beforeEach, describe, expect, it } from 'vitest'
import { handle, type Env } from '@/server/api'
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

async function setup(courts: number) {
  const s = await call('POST', '/api/setup', { name: 'Auto Club', slug: 'auto-club', owner_label: 'Owner' })
  const owner = (await call('POST', '/api/auth/redeem', { code: s.data.owner_code })).data.token as string
  const sid = (await op(owner, 'createSession', { court_count: courts })).data.id as string
  const add = async (n: string, g: 'male' | 'female', r: number) => {
    const x = await op(owner, 'registerPlayer', { display_name: n, gender: g, rating: r })
    expect(x.ok, JSON.stringify(x)).toBe(true)
    return x.data.id as string
  }
  return { owner, sid, add }
}
const onCourt = (st: any) => (st.live.matches as { status: string }[]).filter(m => m.status === 'assigned' || m.status === 'in_progress')

describe('auto draw', () => {
  it('stays manual unless turned on', async () => {
    const { owner, sid, add } = await setup(1)
    for (const n of ['A1', 'A2', 'A3', 'A4']) await op(owner, 'checkIn', { session_id: sid, player_id: await add(n, 'male', 1400) })
    expect(onCourt(await state(owner))).toHaveLength(0)
  })

  it('starts a game on an open court as soon as four are waiting, and the next one when a game is saved', async () => {
    const { owner, sid, add } = await setup(1)
    expect((await op(owner, 'updateSession', { session_id: sid, auto_draw: true })).data.auto_draw).toBe(true)
    const ids: string[] = []
    for (const n of ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8']) {
      ids.push(await add(n, 'male', 1400))
      await op(owner, 'checkIn', { session_id: sid, player_id: ids[ids.length - 1] })
    }
    let st = await state(owner)
    const first = onCourt(st)
    expect(first).toHaveLength(1)
    const m = first[0] as unknown as { id: string; version: number }
    expect((await op(owner, 'enterScore', { match_id: m.id, expected_version: m.version, score_a: 11, score_b: 5 })).ok).toBe(true)
    st = await state(owner)
    const next = onCourt(st) as unknown as { id: string }[]
    expect(next).toHaveLength(1)
    expect(next[0].id).not.toBe(m.id)
    // the four who waited play next, not the four who just finished
    const playing = (st.live.match_players as { match_id: string; player_id: string; active: number }[]).filter(x => x.match_id === next[0].id).map(x => x.player_id)
    const firstFour = (st.live.match_players as { match_id: string; player_id: string }[]).filter(x => x.match_id === m.id).map(x => x.player_id)
    expect(playing.some(p => firstFour.includes(p))).toBe(false)
  })

  it('keeps each court’s rule: a women’s court waits for four women', async () => {
    const { owner, sid, add } = await setup(1)
    const c1 = (await state(owner)).live.courts[0].id as string
    await op(owner, 'setCourtRule', { session_court_id: c1, format: 'womens' })
    await op(owner, 'updateSession', { session_id: sid, auto_draw: true })
    for (const n of ['M1', 'M2', 'M3', 'M4']) await op(owner, 'checkIn', { session_id: sid, player_id: await add(n, 'male', 1400) })
    expect(onCourt(await state(owner))).toHaveLength(0)
    for (const n of ['W1', 'W2', 'W3', 'W4']) await op(owner, 'checkIn', { session_id: sid, player_id: await add(n, 'female', 1400) })
    const st = await state(owner)
    expect(onCourt(st)).toHaveLength(1)
    const genders = new Map((st.players as { id: string; gender: string }[]).map(p => [p.id, p.gender]))
    const mp = (st.live.match_players as { player_id: string; active: number }[]).filter(x => x.active)
    expect(mp.every(x => genders.get(x.player_id) === 'female')).toBe(true)
  })
})
