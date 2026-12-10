import { emptyClub } from '../../site/model.js'

const LIMIT = 1_500_000
const encoder = new TextEncoder()
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer'
}

function json(body, status = 200) {
  return Response.json(body, { status, headers })
}

async function authorized(request, key) {
  const auth = request.headers.get('Authorization') || ''
  if (!auth.startsWith('Bearer ') || auth.length > 1024) return false
  const hash = value => crypto.subtle.digest('SHA-256', encoder.encode(value))
  const [received, configured] = await Promise.all([hash(auth.slice(7)), hash(key)])
  const a = new Uint8Array(received)
  const b = new Uint8Array(configured)
  let difference = 0
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i]
  return difference === 0
}

function validState(state) {
  if (!state || !Array.isArray(state.players) || !Array.isArray(state.history) ||
      !Array.isArray(state.courts) || !Array.isArray(state.audit) || !state.settings ||
      (state.paused !== undefined && !Array.isArray(state.paused)) ||
      !Number.isFinite(state.session) || !Number.isSafeInteger(state.round)) return false
  const players = new Set()
  for (const p of state.players) {
    if (!p || typeof p.id !== 'string' || players.has(p.id) || typeof p.name !== 'string' ||
        !p.name.trim() || p.name.length > 50 || !['M', 'F'].includes(p.gender) ||
        !['present', 'resting', 'out'].includes(p.status) || !Number.isFinite(p.waitSince) ||
        !['rating', 'wins', 'losses', 'rankedGames', 'today'].every(key => Number.isSafeInteger(p[key]) && p[key] >= 0)) return false
    players.add(p.id)
  }
  const s = state.settings
  const validSettings = [1, 2, 3, 4, 5, 6].includes(s.courts) && ['mixed', 'open', 'separated'].includes(s.format) &&
    ['smart', 'random', 'competitive'].includes(s.mode) && [11, 15, 21].includes(s.target) &&
    [1, 2].includes(s.winBy) && ['rally', 'sideout'].includes(s.scoring) &&
    typeof s.ranked === 'boolean' && typeof s.avoidSitOuts === 'boolean' &&
    ['strength', 'partners', 'opponents', 'rotation'].every(key => Number.isSafeInteger(s[key]) && s[key] >= 0 && s[key] <= 100)
  if (!validSettings) return false

  const matchIds = new Set()
  const slots = new Set()
  const activePlayers = new Set()
  for (const matches of [state.courts, state.history, state.paused || []]) {
    const active = matches === state.courts
    for (const m of matches) {
      if (!m || typeof m.id !== 'string' || matchIds.has(m.id) || !Array.isArray(m.teams) || m.teams.length !== 2 ||
          !m.teams.every(team => Array.isArray(team) && team.length === 2) || !Array.isArray(m.score) || m.score.length !== 2 ||
          !m.score.every(value => Number.isSafeInteger(value) && value >= 0) || !Array.isArray(m.events) ||
          !Array.isArray(m.overrides) || !Number.isFinite(m.started)) return false
      const participants = m.teams.flat()
      if (new Set(participants).size !== 4 || !participants.every(id => players.has(id))) return false
      matchIds.add(m.id)
      if (!active) {
        if (matches === state.history) {
          if (![0, 1].includes(m.winner) || !Number.isFinite(m.ended)) return false
        } else if (!Number.isFinite(m.pausedAt)) return false
        continue
      }
      if (!Number.isInteger(m.slot) || m.slot < 1 || m.slot > s.courts || slots.has(m.slot) ||
          participants.some(id => activePlayers.has(id))) return false
      slots.add(m.slot)
      participants.forEach(id => activePlayers.add(id))
    }
  }
  return true
}

async function readBody(request) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let body = ''
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return JSON.parse(body + decoder.decode())
    size += value.byteLength
    if (size > LIMIT) {
      await reader.cancel()
      throw new RangeError('State exceeds the storage limit.')
    }
    body += decoder.decode(value, { stream: true })
  }
}

export async function onRequest({ request, env }) {
  if (!['GET', 'PUT'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, PUT' } })
  }
  if (!env.CLUB_DB || typeof env.CLUB_KEY !== 'string' || env.CLUB_KEY.length < 24) {
    return json({ error: 'Shared club storage needs to be configured by the organizer.' }, 503)
  }
  if (!await authorized(request, env.CLUB_KEY)) return json({ error: 'The organizer key was not accepted.' }, 401)

  try {
    const db = env.CLUB_DB
    if (request.method === 'GET') {
      await db.prepare("INSERT OR IGNORE INTO club_state (id, version, change_id, state) VALUES (1, 0, '', ?)")
        .bind(JSON.stringify(emptyClub())).run()
      const record = await db.prepare('SELECT version, state FROM club_state WHERE id = 1').first()
      return json({ version: record.version, state: JSON.parse(record.state) })
    }

    let payload
    try { payload = await readBody(request) }
    catch (error) {
      return error instanceof RangeError ? json({ error: error.message }, 413) : json({ error: 'Invalid save request.' }, 400)
    }
    if (!payload || !Number.isSafeInteger(payload.version) || payload.version < 0 ||
        !/^[0-9a-f-]{36}$/i.test(payload.changeId || '') || !validState(payload.state)) {
      return json({ error: 'Invalid club data.' }, 400)
    }

    const state = JSON.stringify(payload.state)
    const updated = await db.prepare(
      'UPDATE club_state SET state = ?, change_id = ?, version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1 AND version = ? RETURNING version'
    ).bind(state, payload.changeId, payload.version).first()
    if (updated) return json({ version: updated.version, state: payload.state })
    const current = await db.prepare('SELECT version, change_id FROM club_state WHERE id = 1').first()
    if (current?.change_id === payload.changeId) return json({ version: current.version, state: payload.state })
    return json({ error: 'Another device updated the club. Your pending edits are saved locally.' }, 409)
  } catch (error) {
    console.error('PickleHub database request failed', error)
    return json({ error: 'Shared club storage is unavailable. Check the database binding and schema, then try again.' }, 503)
  }
}
