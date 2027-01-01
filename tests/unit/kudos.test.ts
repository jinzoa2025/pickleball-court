import { beforeEach, describe, expect, it } from 'vitest'
import { handle, type Env } from '@/server/api'
import { kudosGive } from '@/server/kudos'
import { clubDay, kudoChips } from '@/domain/kudos'
import { testDb } from '../support/sqlite'

type Res = { status: number; ok: boolean; data?: any; error?: { code: string; message: string } }
let env: Env & { DB: ReturnType<typeof testDb> }

async function call(method: string, path: string, body?: unknown, token?: string): Promise<Res> {
  const r = await handle(new Request(`https://club.test${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }), env)
  return { status: r.status, ...(await r.json()) as { ok: boolean } }
}
async function club(slug: string) {
  const s = await call('POST', '/api/setup', { name: `Club ${slug}`, slug, owner_label: 'Owner' })
  const t = await call('POST', '/api/auth/redeem', { code: s.data.owner_code })
  const token = t.data.token as string
  const add = async (n: string) => (await call('POST', '/api/op/registerPlayer', { display_name: n, gender: 'male', rating: 1300 }, token)).data.id as string
  return { token, clubId: s.data.club_id as string, add }
}

beforeEach(() => { env = { DB: testDb() } })

describe('kudos', () => {
  it('gives, counts once a day per giver, and takes back', async () => {
    const { token, add } = await club('kudos-one')
    const ana = await add('Ana Cruz')
    let r = await call('GET', `/api/kudos?player=${ana}`, undefined, token)
    expect(r.data).toMatchObject({ total: 0, counts: {}, mine_today: [], can_give: true })
    r = await call('POST', '/api/kudos', { player_id: ana, tag: 'serve', on: true }, token)
    expect(r.data.counts).toEqual({ serve: 1 })
    r = await call('POST', '/api/kudos', { player_id: ana, tag: 'serve', on: true }, token)
    expect(r.data.counts).toEqual({ serve: 1 })
    r = await call('POST', '/api/kudos', { player_id: ana, tag: 'fair_play', on: true }, token)
    expect(r.data).toMatchObject({ total: 2, mine_today: expect.arrayContaining(['serve', 'fair_play']) })
    r = await call('POST', '/api/kudos', { player_id: ana, tag: 'serve', on: false }, token)
    expect(r.data.counts).toEqual({ fair_play: 1 })
  })

  it('does not bump the club change counter, so other phones do not reload', async () => {
    const { token, add } = await club('kudos-seq')
    const ana = await add('Ana Cruz')
    const before = (await call('GET', '/api/sync', undefined, token)).data.seq
    await call('POST', '/api/kudos', { player_id: ana, tag: 'dink', on: true }, token)
    expect((await call('GET', '/api/sync', undefined, token)).data.seq).toBe(before)
  })

  it('refuses unknown kudos, other clubs’ players and kudos to yourself', async () => {
    const a = await club('kudos-a'), b = await club('kudos-b')
    const ana = await a.add('Ana Cruz'), ben = await b.add('Ben Lim')
    expect((await call('POST', '/api/kudos', { player_id: ana, tag: 'smash', on: true }, a.token)).error?.code).toBe('PH_INVALID')
    expect((await call('POST', '/api/kudos', { player_id: ben, tag: 'serve', on: true }, a.token)).error?.code).toBe('PH_NOT_FOUND')
    expect((await call('GET', `/api/kudos?player=${ben}`, undefined, a.token)).error?.code).toBe('PH_NOT_FOUND')
    const ctx = { db: env.DB, clubId: a.clubId, role: 'player' as const, actor: 'x', actorLabel: 'Ana', now: () => Date.now(), playerId: ana }
    await expect(kudosGive(ctx, { player_id: ana, tag: 'serve', on: true })).rejects.toMatchObject({ code: 'PH_FORBIDDEN' })
  })

  it('counts a new day as new kudos from the same giver', async () => {
    const { clubId, add } = await club('kudos-days')
    const ana = await add('Ana Cruz'), ben = await add('Ben Lim')
    let t = Date.UTC(2027, 0, 1, 3)
    const ctx = { db: env.DB, clubId, role: 'player' as const, actor: 'x', actorLabel: 'Ben', now: () => t, playerId: ben }
    await kudosGive(ctx, { player_id: ana, tag: 'drive', on: true })
    t += 864e5
    const v = await kudosGive(ctx, { player_id: ana, tag: 'drive', on: true })
    expect(v.counts).toEqual({ drive: 2 })
  })

  it('shows chips biggest first and uses the club day', () => {
    expect(kudoChips({ dink: 2, serve: 5, positivity: 2 }).map(k => `${k.n} ${k.label}`)).toEqual(['5 Serve', '2 Dink', '2 Positivity'])
    expect(clubDay(Date.UTC(2026, 11, 31, 17), 'Asia/Manila')).toBe('2027-01-01')
  })
})
