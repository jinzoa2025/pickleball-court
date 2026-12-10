const key = 'picklehub.club.v1'
let token = sessionStorage.getItem('picklehub.session') || ''
export let club = JSON.parse(localStorage.getItem(key) || 'null')
export let active = Boolean(token && club)
export let busy = false

async function request(method, body) {
  const response = await fetch('/api/club', {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store'
  })
  if (!response.ok) {
    const details = await response.json().catch(() => ({}))
    const error = new Error(details.error || 'Club service is unavailable.')
    error.status = response.status
    throw error
  }
  return response.json()
}

function persist() {
  if (club) localStorage.setItem(key, JSON.stringify(club))
}

export async function connect(secret) {
  const previous = token
  token = secret
  try {
    const result = await request('GET')
    if (!club?.dirty) club = result
    active = true
    sessionStorage.setItem('picklehub.session', token)
    persist()
  } catch (error) {
    token = previous
    throw error
  }
}

export function disconnect() {
  token = ''
  active = false
  sessionStorage.removeItem('picklehub.session')
  // Keep only unsynced work so an organizer can recover it after signing in.
  if (!club?.dirty) {
    club = null
    localStorage.removeItem(key)
  }
}

export function update(state) {
  club = { ...club, state, dirty: true, changeId: crypto.randomUUID() }
  persist()
}

export async function sync() {
  if (!active || busy || club.conflict) return false
  busy = true
  try {
    if (club.dirty) {
      const sent = club
      const result = await request('PUT', { version: sent.version, state: sent.state, changeId: sent.changeId })
      club = club.changeId === sent.changeId ? result : { ...club, version: result.version }
      persist()
      return true
    }
    const result = await request('GET')
    if (!club.dirty && result.version !== club.version) {
      club = result
      persist()
      return true
    }
    return false
  } catch (error) {
    if (error.status === 409) {
      club.conflict = true
      persist()
    }
    throw error
  } finally {
    busy = false
  }
}

export async function recover() {
  club = await request('GET')
  persist()
}
