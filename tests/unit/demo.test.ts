import { describe, expect, it } from 'vitest'
import { handle } from '@/server/api'
import { seedDemo } from '@/demo/seed'
import { testDb } from '../support/sqlite'

describe('demo club seed', () => {
  it('builds past nights and a live session through the normal club actions', async () => {
    const DB = testDb()
    const t0 = Date.now()
    const { ownerCode } = await seedDemo(DB)
    const call = async (path: string, token?: string, body?: unknown) => (await handle(new Request(`https://x.test${path}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: token ? { Authorization: `Bearer ${token}` } : {} }), { DB })).json() as Promise<any>
    const r = await call('/api/auth/redeem', undefined, { code: ownerCode })
    const st = (await call('/api/state', r.data.token)).data
    expect(st.players).toHaveLength(16)
    expect(st.live.session.state).toBe('active')
    expect(st.live.matches.filter((m: any) => m.status === 'in_progress')).toHaveLength(2)
    expect(st.live.queue.filter((q: any) => q.state === 'waiting').length).toBe(4)
    const res = (await call('/api/results', r.data.token)).data
    expect(res.matches.filter((m: any) => m.status === 'completed').length).toBe(15 + 16 + 17 + 18 + 4)
    expect(st.players.filter((p: any) => p.ranked_games >= 10).length).toBeGreaterThan(8)
    const pub = (await call('/api/public/demo-club')).data
    expect(pub.courts.filter((c: any) => c.match).length).toBe(2)
    const ts = (await call('/api/tournaments', r.data.token)).data
    expect(ts).toMatchObject([{ name: "Women's doubles", phase: 'bracket', teams: 10, live: 1 }])
    const g = st.schedule.find((x: any) => x.event)
    expect(g.event).toMatchObject({ fee: 180, guests_max: 1 })
    expect(g.signups.filter((x: any) => x.status === 'confirmed')).toHaveLength(17)
    expect(st.live.signups).toHaveLength(3)
    expect(st.announcements[0].event_key).toBe(g.event.share_key)
    expect((await call(`/api/e/${g.event.share_key}`)).data.confirmed_seats).toBe(20)
    expect((await call('/api/e/demotonight1')).data.state).toBe('active')
    expect(Date.now() - t0).toBeLessThan(20000)
  }, 30000)
})

describe('demo on sql.js (the browser engine)', () => {
  it('runs the same seed and API on sql.js', async () => {
    const { default: initSqlJs } = await import('sql.js')
    const { readFileSync } = await import('node:fs')
    const { sqljsDb } = await import('@/demo/sqljs')
    const SQL = await initSqlJs()
    const d = new SQL.Database(); d.exec(readFileSync('migrations/0001_init.sql', 'utf8')); d.exec(readFileSync('migrations/0002_club_signups.sql', 'utf8')); d.exec(readFileSync('migrations/0003_members.sql', 'utf8')); d.exec(readFileSync('migrations/0004_chat_levels.sql', 'utf8')); d.exec(readFileSync('migrations/0005_tournaments.sql', 'utf8')); d.exec(readFileSync('migrations/0006_events.sql', 'utf8')); d.exec(readFileSync('migrations/0007_fixed_points.sql', 'utf8')); d.exec(readFileSync('migrations/0008_star_cache.sql', 'utf8')); d.exec(readFileSync('migrations/0009_link_invites.sql', 'utf8'))
    const DB = sqljsDb(d)
    const { ownerCode } = await seedDemo(DB)
    const r = await (await handle(new Request('https://x.test/api/auth/redeem', { method: 'POST', body: JSON.stringify({ code: ownerCode }) }), { DB })).json() as any
    const st = await (await handle(new Request('https://x.test/api/state', { headers: { Authorization: `Bearer ${r.data.token}` } }), { DB })).json() as any
    expect(st.data.live.matches.filter((m: any) => m.status === 'in_progress')).toHaveLength(2)
    const copy = new SQL.Database(d.export())
    expect(copy.exec('SELECT count(*) FROM players')[0].values[0][0]).toBe(16)
  }, 30000)
})
