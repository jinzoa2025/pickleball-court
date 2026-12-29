import { beforeEach, describe, expect, it } from 'vitest'
import { handle, type Env } from '@/server/api'
import { testDb } from '../support/sqlite'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { adaptSqlite } from '@/server/db'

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
async function signIn(code: string) { const r = await call('POST', '/api/auth/redeem', { code }); expect(r.ok).toBe(true); return r.data.token as string }
async function club() {
  const s = await call('POST', '/api/setup', { name: 'Test Picklers', slug: 'test-picklers', owner_label: 'Owner' })
  const owner = await signIn(s.data.owner_code)
  const mk = async (role: string) => signIn((await op(owner, 'createAccessCode', { label: role, role })).data.code)
  return { owner, scorer: await mk('scorer'), player: await mk('player') }
}
const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Pair ${i + 1}` }))

beforeEach(() => { env = { DB: testDb() } })

describe('tournaments over the API', () => {
  it('runs groups, then a bracket, with the live link updating as scores come in', async () => {
    const { owner, scorer, player } = await club()
    expect((await op(player, 'createTournament', { name: 'X', format: 'round_robin', teams: names(4) })).error?.code).toBe('PH_FORBIDDEN')
    const c = await op(owner, 'createTournament', { name: 'Womens doubles', format: 'groups_single', groups: 2, advance: 2, target: 11, teams: names(6) })
    expect(c.ok, JSON.stringify(c)).toBe(true)
    const id = c.data.id
    const list = await call('GET', '/api/tournaments', undefined, player)
    expect(list.data).toMatchObject([{ id, name: 'Womens doubles', phase: 'groups', teams: 6 }])
    const t = (await call('GET', `/api/tournaments/${id}`, undefined, player)).data
    expect(t.data.matches.length).toBe(6)
    const pub = await call('GET', `/api/t/${t.share_key}`)
    expect(pub.ok).toBe(true)
    expect(pub.data.club.name).toBe('Test Picklers')
    expect((await call('GET', `/api/t/${t.share_key}?since=${pub.data.seq}`)).data).toMatchObject({ unchanged: true })

    expect((await op(player, 'tournamentScore', { id, match_id: t.data.matches[0].id, score_a: 11, score_b: 4 })).error?.code).toBe('PH_FORBIDDEN')
    expect((await op(scorer, 'tournamentScore', { id, match_id: t.data.matches[0].id, score_a: 9, score_b: 9 })).error?.message).toMatch(/tie/)
    expect((await op(owner, 'tournamentKnockout', { id })).error?.message).toMatch(/Finish every group game/)
    expect((await op(scorer, 'tournamentPlaying', { id, match_id: t.data.matches[0].id, on: true, court: 'Court 2' })).ok).toBe(true)
    for (const m of t.data.matches) {
      const r = await op(scorer, 'tournamentScore', { id, match_id: m.id, score_a: 11, score_b: 6 })
      expect(r.ok, JSON.stringify(r)).toBe(true)
    }
    const after = await call('GET', `/api/t/${t.share_key}?since=${pub.data.seq}`)
    expect(after.data.unchanged).toBeUndefined()
    expect(after.data.data.matches[0]).toMatchObject({ score: [11, 6], on: false })
    expect((await op(owner, 'editTournament', { id, groups: 3 })).error?.message).toMatch(/draw cannot change/)
    expect((await op(owner, 'editTournament', { id, name: 'Womens doubles A' })).ok).toBe(true)

    expect((await op(owner, 'tournamentKnockout', { id })).ok).toBe(true)
    let full = (await call('GET', `/api/tournaments/${id}`, undefined, owner)).data
    const bracket = full.data.matches.filter((m: any) => m.stage === 'bracket')
    expect(bracket.length).toBe(3)
    expect((await op(scorer, 'tournamentScore', { id, match_id: full.data.matches[0].id, score_a: 4, score_b: 11 })).error?.message).toMatch(/locked/)
    for (const mid of ['W1-1', 'W1-2', 'W2-1']) expect((await op(scorer, 'tournamentScore', { id, match_id: mid, score_a: 11, score_b: 8 })).ok).toBe(true)
    full = (await call('GET', '/api/tournaments', undefined, player)).data[0]
    expect(full).toMatchObject({ phase: 'done', name: 'Womens doubles A' })
    expect(full.champion).toBeTruthy()
    expect((await op(scorer, 'tournamentScore', { id, match_id: 'W1-1', clear: true })).error?.message).toMatch(/Clear that score first/)
    expect((await op(scorer, 'tournamentScore', { id, match_id: 'W2-1', clear: true })).ok).toBe(true)

    expect((await op(owner, 'deleteTournament', { id })).ok).toBe(true)
    expect((await call('GET', '/api/tournaments', undefined, owner)).data).toEqual([])
    expect((await call('GET', `/api/t/${t.share_key}`)).status).toBe(404)
  })

  it('keeps clubs apart', async () => {
    const a = await club()
    const id = (await op(a.owner, 'createTournament', { name: 'Open', format: 'single', teams: names(4) })).data.id
    const s = await call('POST', '/api/setup', { name: 'Other Club', slug: 'other-club', owner_label: 'Other' })
    const other = await signIn(s.data.owner_code)
    expect((await call('GET', `/api/tournaments/${id}`, undefined, other)).status).toBe(404)
    expect((await op(other, 'tournamentScore', { id, match_id: 'W1-1', score_a: 11, score_b: 2 })).status).toBe(404)
  })

  it('says plainly when the server database has no tournaments table yet', async () => {
    const d = new DatabaseSync(':memory:')
    for (const f of ['0001_init.sql', '0002_club_signups.sql', '0003_members.sql', '0004_chat_levels.sql', '0009_link_invites.sql']) d.exec(readFileSync(new URL(`../../migrations/${f}`, import.meta.url), 'utf8'))
    env = { DB: adaptSqlite({ query: (q, p) => d.prepare(q).all(...(p as never[])) as Record<string, unknown>[], run: (q, p) => Number(d.prepare(q).run(...(p as never[])).changes), exec: q => d.exec(q) }) }
    const { owner } = await club()
    expect((await call('GET', '/api/tournaments', undefined, owner)).data).toEqual([])
    expect((await call('GET', '/api/state', undefined, owner)).ok).toBe(true)
    expect((await op(owner, 'createTournament', { name: 'Open', format: 'single', teams: names(4) })).error?.message).toMatch(/not set up/)
  })
})
