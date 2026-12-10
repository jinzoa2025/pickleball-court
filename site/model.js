const day = 86400000
export const formats = { mixed: 'Mixed doubles', open: 'Open doubles', separated: 'Men’s / women’s doubles' }
export const modes = { smart: 'Balanced random', random: 'Pure random', competitive: 'Competitive' }
export const defaultSettings = {
  courts: 2, format: 'mixed', mode: 'competitive', target: 11, winBy: 2, scoring: 'rally', ranked: true,
  strength: 35, partners: 20, opponents: 10, rotation: 35, avoidSitOuts: true
}
export function emptyClub() {
  return { players: [], courts: [], paused: [], history: [], audit: [], round: 1, session: Date.now(), lastDraw: null, settings: { ...defaultSettings } }
}
export const playerBy = (state, id) => state.players.find(player => player.id === id)
export const division = rating => [[2000, 'Diamond'], [1800, 'Platinum'], [1600, 'Gold'], [1400, 'Silver'], [1200, 'Bronze'], [0, 'Rookie']].find(([min]) => rating >= min)?.[1] || 'Rookie'
export const mean = values => values.reduce((sum, n) => sum + n, 0) / (values.length || 1)
export const expected = (a, b) => 1 / (1 + 10 ** ((b - a) / 400))
export const ratingOf = (state, team) => Math.round(mean(team.map(id => playerBy(state, id).rating)))
export const winRate = (wins, losses) => wins + losses ? Math.round(100 * wins / (wins + losses)) : null
const keyOf = (a, b) => [a, b].sort().join('|')

export function available(state) {
  const playing = new Set(state.courts.flatMap(match => match.teams.flat()))
  return state.players.filter(p => p.status === 'present' && !playing.has(p.id))
    .sort((a, b) => a.waitSince - b.waitSince || a.today - b.today)
}

export function openSlots(state) {
  const occupied = new Set(state.courts.map(match => match.slot))
  return Array.from({ length: state.settings.courts }, (_, n) => n + 1).filter(slot => !occupied.has(slot))
}

export function setCourtCount(state, count, now = Date.now()) {
  state.settings.courts = count
  const closed = state.courts.filter(match => match.slot > count)
  state.courts = state.courts.filter(match => match.slot <= count)
  state.paused ||= []
  for (const match of closed) {
    match.pausedAt = now
    state.paused.push(match)
    match.teams.flat().forEach(id => { playerBy(state, id).waitSince = now })
  }
  return closed.length
}

export function resumeSlot(state, match) {
  const ready = new Set(available(state).map(player => player.id))
  if (!match.teams.flat().every(id => ready.has(id))) return undefined
  const slots = openSlots(state)
  return slots.includes(match.slot) ? match.slot : slots[0]
}

export function resumeMatch(state, match, slot, now = Date.now()) {
  match.slot = slot
  match.pausedMs = (match.pausedMs || 0) + Math.max(0, now - match.pausedAt)
  delete match.pausedAt
  state.paused = state.paused.filter(paused => paused.id !== match.id)
  state.courts.push(match)
}

export function validTeams(teams, state, format) {
  const genders = teams.map(team => team.map(id => playerBy(state, id).gender))
  if (format === 'mixed') return genders.every(team => team[0] !== team[1])
  if (format === 'separated') return genders.flat().every(gender => gender === genders[0][0])
  return true
}

function shuffle(values, random) {
  const result = [...values]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

function matchSlots(players, format) {
  const male = players.filter(p => p.gender === 'M').length
  const female = players.length - male
  if (format === 'mixed') return Math.floor(Math.min(male, female) / 2)
  if (format === 'separated') return Math.floor(male / 4) + Math.floor(female / 4)
  return Math.floor(players.length / 4)
}

export function planDraw(state, random = Math.random, slots = openSlots(state)) {
  const queue = available(state)
  const settings = state.settings
  const count = Math.min(slots.length, matchSlots(queue, settings.format))
  if (!count) return null

  const partner = new Map(), opponent = new Map()
  const recent = [...state.history, ...state.courts].slice(-40)
  for (const { teams: [a, b] } of recent) {
    for (const team of [a, b]) {
      const key = keyOf(...team)
      partner.set(key, (partner.get(key) || 0) + 1)
    }
    for (const first of a) for (const second of b) {
      const key = keyOf(first, second)
      opponent.set(key, (opponent.get(key) || 0) + 1)
    }
  }

  const indexes = new Map(queue.map((player, index) => [player.id, index]))
  const lookup = new Map(queue.map(player => [player.id, player]))
  const pure = settings.mode === 'random'
  const candidates = []
  for (let attempt = 0; attempt < (pure ? 1 : 320); attempt++) {
    let pool = shuffle(queue, random)
    const plans = []
    let total = 0
    for (const slot of slots.slice(0, count)) {
      const men = pool.filter(p => p.gender === 'M'), women = pool.filter(p => p.gender === 'F')
      let players = pool.slice(0, 4)
      if (settings.format === 'mixed') players = [men[0], women[0], men[1], women[1]]
      if (settings.format === 'separated') {
        const eligible = [men, women].filter(group => group.length >= 4)
        players = eligible[Math.floor(random() * eligible.length)].slice(0, 4)
      }
      const selected = players.map(p => p.id)
      pool = pool.filter(p => !selected.includes(p.id))
      const teams = [selected.slice(0, 2), selected.slice(2)]
      const ratings = teams.map(team => Math.round(mean(team.map(id => lookup.get(id).rating))))
      const probability = expected(...ratings)
      const partnerRepeats = teams.reduce((sum, team) => sum + (partner.get(keyOf(...team)) || 0), 0)
      const opponentRepeats = teams[0].reduce((sum, a) => sum + teams[1].reduce((n, b) => n + (opponent.get(keyOf(a, b)) || 0), 0), 0)
      const queueCost = mean(players.map(p => indexes.get(p.id) / Math.max(1, queue.length - 1)))
      const gamesCost = mean(players.map(p => p.today)) / Math.max(1, ...queue.map(p => p.today))
      const selectedSkillSpread = (Math.max(...players.map(p => p.rating)) - Math.min(...players.map(p => p.rating))) / 800
      total += settings.strength * Math.abs(probability - 0.5) * 2
        + settings.partners * Math.min(partnerRepeats / 6, 1)
        + settings.opponents * Math.min(opponentRepeats / 12, 1)
        + settings.rotation * (queueCost * 0.7 + gamesCost * 0.3)
        + (settings.avoidSitOuts ? 22 * mean(pool.map(p => (p.sitOuts || 0) > 0 ? 1 : 0)) : 0)
        + (settings.mode === 'competitive' ? selectedSkillSpread * 6 + (probability < 0.4 || probability > 0.6 ? 8 : 0) : 0)
      plans.push({ slot, teams, ratings, probability, partnerRepeats, opponentRepeats,
        waitingPriority: players.filter(p => indexes.get(p.id) < count * 4).length })
    }
    candidates.push({ plans, total, waiting: pool.map(p => p.id) })
  }
  candidates.sort((a, b) => a.total - b.total)
  const near = candidates.filter(candidate => candidate.total <= candidates[0].total + 3)
  return near[Math.floor(random() * near.length)]
}

export function assign(state, draw, now = Date.now()) {
  const settings = state.settings
  const matches = draw.plans.map(plan => ({
    ...plan, id: crypto.randomUUID(), format: settings.format, round: state.round,
    score: [0, 0], events: [], started: now, target: settings.target, winBy: settings.winBy,
    ranked: settings.ranked, scoring: settings.scoring, serve: 0, server: 2, overrides: []
  }))
  const selected = new Set(matches.flatMap(match => match.teams.flat()))
  for (const player of state.players) {
    if (selected.has(player.id)) player.sitOuts = 0
    if (draw.waiting.includes(player.id)) player.sitOuts = (player.sitOuts || 0) + 1
  }
  state.courts.push(...matches)
  state.lastDraw = { round: state.round, mode: settings.mode, waiting: draw.waiting, count: matches.length }
  state.round++
}

export function winnerOf(match) {
  const [a, b] = match.score
  if (Math.max(a, b) < match.target || Math.abs(a - b) < match.winBy) return null
  return Number(b > a)
}

export function rally(match, side) {
  if (winnerOf(match) !== null) return
  match.events.push({ score: [...match.score], serve: match.serve, server: match.server })
  if (match.scoring === 'rally' || match.serve === side) match.score[side]++
  if (match.serve === side) return
  if (match.scoring === 'rally' || match.server === 2) {
    match.serve = side
    match.server = 1
  } else {
    match.server = 2
  }
}

export function undoRally(match) {
  const previous = match.events.pop()
  if (previous) Object.assign(match, previous)
}

export function finish(state, match, now = Date.now()) {
  const winner = winnerOf(match)
  if (winner === null) return false
  const delta = match.ranked ? Math.round(32 * (1 - expected(match.ratings[winner], match.ratings[1 - winner]))) : 0
  const changes = {}
  match.teams.forEach((team, side) => team.forEach(id => {
    const p = playerBy(state, id)
    const won = side === winner
    const before = p.rating
    p.rating = Math.max(0, p.rating + (won ? delta : -delta))
    p[won ? 'wins' : 'losses']++
    if (match.ranked) p.rankedGames++
    p.today++
    p.waitSince = now
    changes[id] = { before, after: p.rating }
  }))
  state.history.push({ ...match, ended: now, winner, changes })
  state.courts = state.courts.filter(court => court.id !== match.id)
  return true
}

export function demoClub() {
  const state = emptyClub()
  const names = ['Christian', 'Mia', 'John', 'Anna', 'Mark', 'Grace', 'James', 'Sarah', 'Paul', 'Jane', 'Alex', 'Kate']
  const ratings = [1520, 1410, 1450, 1440, 1540, 1380, 1490, 1430, 1350, 1340, 1460, 1450]
  state.players = names.map((name, i) => ({ id: 'demo-' + i, name, gender: i % 2 ? 'F' : 'M',
    rating: ratings[i], wins: 0, losses: 0, rankedGames: 0, today: 0, status: 'present', waitSince: Date.now() + i, sitOuts: 0 }))
  for (let n = 0; n < 24; n++) {
    const i = (n * 2) % 12
    const j = (i + 2 + 2 * (n % 5)) % 12
    const teams = [[i, i + 1], [j, j + 1]].map(team => team.map(k => state.players[k].id))
    const time = state.session - day * (7 - Math.floor(n / 4)) + n * 120000
    const match = { id: 'sample-' + n, teams, ratings: teams.map(t => ratingOf(state, t)), slot: n % 2 + 1,
      format: 'mixed', score: n % 3 ? [11, 5 + n % 4] : [7, 11], ranked: true, target: 11, winBy: 2,
      started: time - (8 + n % 7) * 60000, events: [], overrides: [] }
    finish(state, match, time)
  }
  state.players.forEach((p, i) => { p.today = 0; p.waitSince = state.session + i })
  const plans = [0, 4].map((i, n) => {
    const teams = [[i, i + 1], [i + 2, i + 3]].map(team => team.map(k => state.players[k].id))
    const ratings = teams.map(t => ratingOf(state, t))
    return { slot: n + 1, teams, ratings, probability: expected(...ratings), partnerRepeats: 0, opponentRepeats: 0, waitingPriority: 4 }
  })
  assign(state, { plans, waiting: state.players.slice(8).map(p => p.id) })
  state.courts[0].score = [8, 6]
  state.courts[1].score = [4, 7]
  return state
}
