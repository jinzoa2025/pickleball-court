import { beforeEach, describe, expect, it } from 'vitest'
import { handle, type Env } from '@/server/api'
import { testDb } from '../support/sqlite'

type Res = { status: number; ok: boolean; data?: any; error?: { code: string; message: string } }
let env: Env
let ipN = 0
async function call(method: string, path: string, body?: unknown, token?: string): Promise<Res> {
  const r = await handle(new Request(`https://club.test${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `198.51.100.${ipN}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }), env)
  return { status: r.status, ...(await r.json()) as { ok: boolean } }
}
const op = (token: string, name: string, args: unknown) => call('POST', `/api/op/${name}`, args, token)
async function signIn(code: string) { const r = await call('POST', '/api/auth/redeem', { code }); expect(r.ok).toBe(true); return r.data.token as string }
async function account(n: string) { ipN++; const r = await call('POST', '/api/me/signup', { username: `${n}_pb`, password: 'pickle-pass-1', display_name: n[0].toUpperCase() + n.slice(1) }); expect(r.ok, JSON.stringify(r)).toBe(true); return r.data.token as string }

beforeEach(() => { env = { DB: testDb() } })

describe('sign-up pages for scheduled games', () => {
  it('runs a paid open play: page, waitlist, confirm, full, announcement, check-in with guests', async () => {
    const s = await call('POST', '/api/setup', { name: 'Tubod Picklers', slug: 'tubod-picklers', owner_label: 'Owner' })
    const owner = await signIn(s.data.owner_code)
    const at = Date.now() + 2 * 864e5
    const details = 'PAY FIRST TO SECURE YOUR SLOT.\nPay via GCash.\nNo cancellation 1 day before.'
    const g = await op(owner, 'scheduleSession', { title: '3 courts open play', scheduled_at: at, planned_end: at + 4 * 3_600_000, location: 'Tubod Gym', capacity: 4, court_count: 3,
      fee: 180, details, map_url: 'https://maps.google.com/?q=Tubod', guests_max: 1, announce: true })
    expect(g.ok, JSON.stringify(g)).toBe(true)
    const key = g.data.share_key as string
    expect(key).toMatch(/^[a-z0-9]{12}$/)
    expect((await op(owner, 'scheduleSession', { scheduled_at: at, map_url: 'javascript:alert(1)' })).status).toBe(400)

    // the note shows as club news
    let st = (await call('GET', '/api/state', undefined, owner)).data
    expect(st.announcements[0]).toMatchObject({ event_key: key, body: details })
    expect(st.announcements[0].title).toMatch(/^3 courts open play · /)
    expect(st.schedule[0].event).toMatchObject({ share_key: key, fee: 180, guests_max: 1 })

    // anyone with the link sees the page, no sign-in
    const pub = await call('GET', `/api/e/${key}`)
    expect(pub.data).toMatchObject({ title: '3 courts open play', fee: 180, capacity: 4, details, location: 'Tubod Gym', confirmed: [], waitlist: [], mine: null, club: { name: 'Tubod Picklers' } })
    expect((await call('GET', '/api/e/zzzzzzzzzzzz')).status).toBe(404)
    expect((await call('POST', `/api/e/${key}/join`, {})).status).toBe(401)

    const ana = await account('ana'), ben = await account('ben'), cy = await account('cy'), dee = await account('dee')
    expect((await call('POST', `/api/e/${key}/join`, { guests: 2 }, ana)).status).toBe(400)
    expect((await call('POST', `/api/e/${key}/join`, { guests: 1, guest_names: ['Lito'] }, ana)).data.status).toBe('pending')
    for (const t of [ben, cy, dee]) expect((await call('POST', `/api/e/${key}/join`, {}, t)).ok).toBe(true)
    const page = (await call('GET', `/api/e/${key}`, undefined, ana)).data
    expect(page.waitlist.map((x: any) => x.name)).toEqual(['Ana', 'Ben', 'Cy', 'Dee'])
    expect(page.waitlist_seats).toBe(5)
    expect(page.mine).toMatchObject({ status: 'pending', guests: 1, guest_names: ['Lito'] })

    // the organizer confirms after payment; people not in the club get in
    st = (await call('GET', '/api/state', undefined, owner)).data
    const su = st.schedule[0].signups as any[]
    expect(su.map(x => x.status)).toEqual(['pending', 'pending', 'pending', 'pending'])
    const id = (n: string) => su.find(x => x.name === n).id
    expect((await op(owner, 'decideSignup', { signup_id: id('Ana'), status: 'confirmed', paid: true })).ok).toBe(true)
    expect((await op(owner, 'decideSignup', { signup_id: id('Ben'), status: 'confirmed' })).ok).toBe(true)
    expect((await op(owner, 'decideSignup', { signup_id: id('Cy'), status: 'confirmed' })).ok).toBe(true)
    expect((await op(owner, 'decideSignup', { signup_id: id('Dee'), status: 'confirmed' })).error?.code).toBe('PH_FULL')
    expect((await op(owner, 'decideSignup', { signup_id: id('Dee'), status: 'cancelled' })).ok).toBe(true)
    st = (await call('GET', '/api/state', undefined, owner)).data
    expect(st.members.map((m: any) => m.display_name).sort()).toEqual(['Ana', 'Ben', 'Cy'])
    expect(st.schedule[0].signups.find((x: any) => x.name === 'Ana')).toMatchObject({ status: 'confirmed', paid: true, guest_names: ['Lito'] })
    const pub2 = (await call('GET', `/api/e/${key}`, undefined, dee)).data
    expect(pub2.confirmed_seats).toBe(4)
    expect(pub2.mine).toBeNull()

    // a confirmed player cannot change guests on their own, but can take their name off
    expect((await call('POST', `/api/e/${key}/join`, { guests: 0 }, ana)).error?.code).toBe('PH_CONFLICT')
    expect((await call('POST', `/api/e/${key}/cancel`, {}, cy)).ok).toBe(true)
    expect((await call('GET', `/api/e/${key}`)).data.confirmed.map((x: any) => x.name)).toEqual(['Ana', 'Ben'])

    // the profile lists the game the player signed up for
    expect((await call('GET', '/api/me', undefined, ben)).data.signups).toMatchObject([{ event_key: key, status: 'confirmed', title: '3 courts open play' }])

    // changing the note moves the announcement to the top again
    expect((await op(owner, 'saveEvent', { session_id: g.data.id, fee: 200, details: 'New rules', guests_max: 1, announce: true })).ok).toBe(true)
    st = (await call('GET', '/api/state', undefined, owner)).data
    expect(st.announcements.filter((a: any) => a.event_key === key)).toMatchObject([{ body: 'New rules' }])

    // on the day: start, then check in confirmed players with their guests
    expect((await op(owner, 'startScheduled', { session_id: g.data.id })).ok).toBe(true)
    expect((await call('POST', `/api/e/${key}/join`, {}, dee)).error?.code).toBe('PH_CONFLICT')
    st = (await call('GET', '/api/state', undefined, owner)).data
    expect(st.live.signups.map((x: any) => x.name)).toEqual(['Ana', 'Ben'])
    const ci = await op(owner, 'checkInSignups', { session_id: g.data.id })
    expect(ci.data).toEqual({ checked_in: 3 })
    expect((await op(owner, 'checkInSignups', { session_id: g.data.id })).data).toEqual({ checked_in: 0 })
    st = (await call('GET', '/api/state', undefined, owner)).data
    const names = st.live.queue.map((q: any) => st.players.find((p: any) => p.id === q.player_id).display_name).sort()
    expect(names).toEqual(['Ana', 'Ben', 'Lito'])
    expect(st.live.signups.every((x: any) => x.checked_in)).toBe(true)
  })

  it('cancelling a game takes down its page and announcement', async () => {
    const s = await call('POST', '/api/setup', { name: 'Tubod Picklers', slug: 'tubod-picklers', owner_label: 'Owner' })
    const owner = await signIn(s.data.owner_code)
    const g = await op(owner, 'scheduleSession', { scheduled_at: Date.now() + 864e5, details: 'Bring water', announce: true })
    const ana = await account('ana')
    expect((await call('POST', `/api/e/${g.data.share_key}/join`, {}, ana)).ok).toBe(true)
    expect((await op(owner, 'cancelScheduled', { session_id: g.data.id })).ok).toBe(true)
    expect((await call('GET', `/api/e/${g.data.share_key}`)).status).toBe(404)
    expect((await call('GET', '/api/state', undefined, owner)).data.announcements).toEqual([])
  })

  it('a free game confirms players at once, then fills open spots from the waitlist', async () => {
    const s = await call('POST', '/api/setup', { name: 'Tubod Picklers', slug: 'tubod-picklers', owner_label: 'Owner' })
    const owner = await signIn(s.data.owner_code)
    const g = await op(owner, 'scheduleSession', { title: 'Free social', scheduled_at: Date.now() + 864e5, capacity: 4, guests_max: 1 })
    const key = g.data.share_key
    const ana = await account('ana'), ben = await account('ben'), cy = await account('cy'), dee = await account('dee')
    expect((await call('POST', `/api/e/${key}/join`, { guests: 1 }, ana)).data.status).toBe('confirmed')
    expect((await call('POST', `/api/e/${key}/join`, {}, ben)).data.status).toBe('confirmed')
    expect((await call('POST', `/api/e/${key}/join`, { guests: 1 }, cy)).data.status).toBe('pending')
    expect((await call('POST', `/api/e/${key}/join`, {}, dee)).data.status).toBe('confirmed')
    let st = (await call('GET', '/api/state', undefined, owner)).data
    expect(st.members.map((m: any) => m.display_name).sort()).toEqual(['Ana', 'Ben', 'Dee'])
    // Ben leaves: one spot opens, Cy needs two, so Cy waits
    expect((await call('POST', `/api/e/${key}/cancel`, {}, ben)).ok).toBe(true)
    expect((await call('GET', `/api/e/${key}`, undefined, cy)).data.mine.status).toBe('pending')
    // Dee leaves too: two spots, Cy moves up with their guest and joins the club
    expect((await call('POST', `/api/e/${key}/cancel`, {}, dee)).ok).toBe(true)
    const page = (await call('GET', `/api/e/${key}`, undefined, cy)).data
    expect(page.mine.status).toBe('confirmed')
    expect(page.confirmed.map((x: any) => x.name)).toEqual(['Ana', 'Cy'])
    st = (await call('GET', '/api/state', undefined, owner)).data
    expect(st.members.map((m: any) => m.display_name)).toContain('Cy')
    // the organizer removing someone also moves the waitlist up
    const eve = await account('eve')
    expect((await call('POST', `/api/e/${key}/join`, {}, eve)).data.status).toBe('pending')
    const anaId = st.schedule[0].signups.find((x: any) => x.name === 'Ana').id
    expect((await op(owner, 'decideSignup', { signup_id: anaId, status: 'cancelled' })).ok).toBe(true)
    expect((await call('GET', `/api/e/${key}`, undefined, eve)).data.mine.status).toBe('confirmed')
  })

  it('edits a game on the calendar: time, place, spots, and a bigger free game moves the waitlist up', async () => {
    const s = await call('POST', '/api/setup', { name: 'Tubod Picklers', slug: 'tubod-picklers', owner_label: 'Owner' })
    const owner = await signIn(s.data.owner_code)
    const at = Date.now() + 2 * 864e5
    const g = await op(owner, 'scheduleSession', { title: 'Open play', scheduled_at: at, planned_end: at + 3 * 3_600_000, location: 'Gym', capacity: 4, court_count: 2, fee: 0, details: 'Bring water', announce: true })
    const key = g.data.share_key as string
    const names = ['ana', 'ben', 'cy', 'dee', 'eli']
    for (const n of names) expect((await call('POST', `/api/e/${key}/join`, {}, await account(n))).ok).toBe(true)
    let st = (await call('GET', '/api/state', undefined, owner)).data
    expect(st.schedule[0].signups.filter((x: any) => x.status === 'pending')).toHaveLength(1)
    const later = at + 864e5
    const r = await op(owner, 'editScheduled', { session_id: g.data.id, title: 'New Year open play', scheduled_at: later, planned_end: later + 2 * 3_600_000, location: 'Ladgaron Gym', capacity: 8, court_count: 3, mode: 'competitive', format: 'open' })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    st = (await call('GET', '/api/state', undefined, owner)).data
    expect(st.schedule[0]).toMatchObject({ title: 'New Year open play', scheduled_at: later, planned_end: later + 2 * 3_600_000, location: 'Ladgaron Gym', capacity: 8, competition_mode: 'competitive' })
    expect(st.schedule[0].config.court_count).toBe(3)
    // more room in a free game: Eli moves up by himself
    expect(st.schedule[0].signups.every((x: any) => x.status === 'confirmed')).toBe(true)
    // the announcement follows the new name and day
    expect(st.announcements[0].title).toMatch(/^New Year open play · /)
    const page = (await call('GET', `/api/e/${key}`)).data
    expect(page).toMatchObject({ title: 'New Year open play', location: 'Ladgaron Gym', capacity: 8 })
    expect((await op(owner, 'editScheduled', { session_id: g.data.id, scheduled_at: later, planned_end: later - 1 })).status).toBe(400)
    // once it starts, it is changed from the live session instead
    expect((await op(owner, 'startScheduled', { session_id: g.data.id })).ok).toBe(true)
    expect((await op(owner, 'editScheduled', { session_id: g.data.id, scheduled_at: later })).error?.code).toBe('PH_CONFLICT')
  })
})
