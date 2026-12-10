import { formats, modes, available, assign, demoClub, division, expected, finish, openSlots, planDraw, playerBy, rally, ratingOf, resumeMatch, resumeSlot, setCourtCount, undoRally, winnerOf, winRate, validTeams } from './model.js'
import * as cloud from './cloud.js'

const icons = {
  play: '▷', players: '♙', rankings: '▥', history: '◷', settings: '⚙'
}
const labels = { play: 'Play', players: 'Players', rankings: 'Rankings', history: 'History', settings: 'Settings' }
const screen = document.querySelector('#screen')
const tabs = document.querySelector('#tabs')
const dialog = document.querySelector('#dialog')
const toast = document.querySelector('#toast')
const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const labelGender = gender => gender === 'M' ? 'Male' : 'Female'
const percent = n => n === null ? '—' : n + '%'
const date = value => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const initials = name => name.trim().split(/\s+/).slice(0, 2).map(part => [...part][0]).join('').toUpperCase()
const selected = (a, b) => a === b ? 'selected' : ''
const options = (items, current) => Object.entries(items).map(([value, label]) => '<option value="' + safe(value) + '" ' + selected(String(current), value) + '>' + safe(label) + '</option>').join('')
const iconButton = (label, action, data = '', primary = false) => '<button class="button ' + (primary ? 'primary' : '') + '" data-action="' + action + '" ' + data + '>' + label + '</button>'
const avatar = p => '<span class="avatar ' + (p.gender === 'F' ? 'female' : '') + '">' + safe(initials(p.name)) + '</span>'
const nameOf = (state, id) => safe(playerBy(state, id)?.name || 'Unknown')
const demoKey = 'picklehub.demo.v1'
let demo = JSON.parse(localStorage.getItem(demoKey) || 'null') || demoClub()
let pendingDraw = null
let historyPeriod = 'all'
let noticeTimer
let installEvent
let syncError = ''
let previousPage
let previousLineup
let importRows = []
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

function state() { return cloud.active ? cloud.club.state : demo }
function notify(message) {
  clearTimeout(noticeTimer)
  toast.textContent = message
  toast.hidden = false
  noticeTimer = setTimeout(() => { toast.hidden = true }, 4400)
}

function mutate(change) {
  if (cloud.active && cloud.club.conflict) {
    notify('Resolve the sync conflict in Settings before making more changes.')
    return
  }
  const next = structuredClone(state())
  const message = change(next)
  if (message === false) return
  if (cloud.active) cloud.update(next)
  else {
    demo = next
    localStorage.setItem(demoKey, JSON.stringify(demo))
  }
  render()
  if (typeof message === 'string') notify(message)
  void sync()
}

async function sync() {
  try {
    const changed = await cloud.sync()
    const hadError = syncError
    syncError = ''
    if (changed || hadError) {
      if (dialog.open || screen.contains(document.activeElement) && document.activeElement.matches('input,select,textarea')) {
        header()
      } else {
        render()
      }
    }
    if (changed && cloud.club.dirty) void sync()
  } catch (error) {
    syncError = error.message
    if (error.status === 409 && !dialog.open) render()
    else header()
  }
}

function header() {
  const badge = document.querySelector('#connection')
  badge.textContent = !cloud.active ? 'Demo session' : cloud.club.conflict ? 'Sync conflict' :
    cloud.club.dirty || syncError ? 'Sync pending' : 'Club synced'
  badge.className = 'pill ' + (cloud.active && !cloud.club.dirty && !syncError ? 'connected' : 'demo')
  document.querySelector('#club-button').textContent = cloud.active ? 'Club settings' : 'Connect club'
}

function motion(element, frames, options) {
  if (element && !reducedMotion.matches) element.animate(frames, options)
}

function render() {
  header()
  const page = location.hash.slice(1) in labels ? location.hash.slice(1) : 'play'
  const club = state()
  const previousControls = document.activeElement?.dataset
  tabs.innerHTML = Object.entries(labels).map(([id, label]) => '<a href="#' + id + '" class="' + (id === page ? 'active' : '') + '"' +
    (id === page ? ' aria-current="page"' : '') + '><span aria-hidden="true">' + icons[id] + '</span>' + label + '</a>').join('')
  screen.innerHTML = ({ play, players, rankings, history, settings })[page](club)
  const lineup = screen.querySelector('.draw-preview')
  const lineupKey = lineup?.dataset.lineup
  if (page !== previousPage) {
    const intro = screen.querySelector('.hero-copy, .page-heading')
    motion(intro, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: 320, easing: 'cubic-bezier(.2,.75,.3,1)' })
  }
  if (lineupKey && lineupKey !== previousLineup) {
    motion(lineup, [{ opacity: .45, transform: 'translateY(5px)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: 260, easing: 'cubic-bezier(.2,.75,.3,1)' })
  }
  previousPage = page
  previousLineup = lineupKey
  if (previousControls?.action) {
    const same = [...screen.querySelectorAll('[data-action]')].find(control =>
      control.dataset.action === previousControls.action && control.dataset.id === previousControls.id &&
      control.dataset.side === previousControls.side)
    same?.focus({ preventScroll: true })
  }
}

function metric(label, value) {
  return '<div class="metric"><strong>' + value + '</strong><span>' + label + '</span></div>'
}
function empty(title, detail) {
  return '<div class="empty"><strong>' + title + '</strong><p>' + detail + '</p></div>'
}
function heading(title, detail, action = '') {
  return '<div class="page-heading"><div><h1>' + title + '</h1><p>' + detail + '</p></div>' + action + '</div>'
}

function matchCard(club, match) {
  const winner = winnerOf(match)
  const data = 'data-id="' + match.id + '"'
  const sides = match.teams.map((team, side) => {
    const serving = match.serve === side
    return '<div class="side ' + (side === 1 ? 'alternate' : '') + '"><div class="side-head"><span>Team ' + (side + 1) + '</span><small>' +
      (serving ? '● Serve' + (match.scoring === 'sideout' ? ' ' + match.server : '') : '') +
      '</small></div><div class="team-names">' + team.map(id => '<div>' + nameOf(club, id) + '</div>').join('') +
      '</div><div class="score">' + match.score[side] + '</div><button class="point" data-action="score" ' + data + ' data-side="' + side +
      '" aria-label="Team ' + (side + 1) + ' wins rally on court ' + match.slot + '" ' + (winner !== null ? 'disabled' : '') + '>' +
      (match.scoring === 'rally' ? '+ Point' : 'Won rally') + '</button></div>'
  }).join('')
  return '<article class="court" data-match="' + match.id + '"><div class="court-head"><h3><span class="dot"></span>Court ' + match.slot + '</h3><span>' +
    (match.ranked ? 'Ranked' : 'Casual') + ' · ' + formats[match.format] + '</span></div><div class="sides">' + sides + '</div>' +
    '<div class="court-foot"><span>' + (winner === null ? 'To ' + match.target + ' · Win by ' + match.winBy : 'Team ' + (winner + 1) + ' wins') +
    '</span><div>' + (match.events.length ? iconButton('Undo', 'undo', data) : '') +
    (winner === null ? iconButton('Details', 'details', data) : iconButton('Save result', 'finish', data, true)) + '</div></div></article>'
}

function drawKey(club, queue, slots) {
  return JSON.stringify([cloud.active, club.session, club.settings, slots,
    queue.map(p => [p.id, p.rating, p.today, p.waitSince, p.sitOuts]),
    [...club.history, ...club.courts].slice(-40).map(match => match.teams)])
}

function rememberDraw(club, draw, queue = available(club), slots = openSlots(club)) {
  pendingDraw = { key: drawKey(club, queue, slots), draw }
  return draw
}

function nextDraw(club, queue, slots, redraw = false) {
  const key = drawKey(club, queue, slots)
  if (!redraw && pendingDraw?.key === key) return pendingDraw.draw
  const draw = planDraw(club, Math.random, slots.length ? slots : [null])
  return rememberDraw(club, draw, queue, slots)
}

function courtCount(club, id) {
  return '<label class="court-capacity" for="' + id + '"><span>Courts</span><select id="' + id + '" aria-label="Available courts" data-setting="courts">' +
    options({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 }, club.settings.courts) + '</select></label>'
}

function pausedMatches(club) {
  return (club.paused || []).map(match => '<div class="paused-match"><div><strong>Paused · ' + match.score.join('–') +
    '</strong><small>' + match.teams.map(team => team.map(id => nameOf(club, id)).join(' + ')).join(' vs ') + '</small></div>' +
    iconButton('Resume', 'resume', 'data-id="' + match.id + '" ' + (resumeSlot(club, match) ? '' : 'disabled title="An open court and all four players are required"')) + '</div>').join('')
}

function play(club) {
  const queue = available(club)
  const courts = [...club.courts].sort((a, b) => a.slot - b.slot)
  const finished = club.history.filter(match => match.ended >= club.session).length
  const slots = openSlots(club)
  const draw = nextDraw(club, queue, slots)
  return '<section class="hero"><div class="hero-copy"><span class="hero-kicker"><span class="dot"></span> CLUB SESSION</span><h1>Ready to play.</h1>' +
    '<p>' + (cloud.active ? 'Club open play' : 'Open play · Sample club') + ' <span>·</span> ' + formats[club.settings.format] + '</p></div></section>' +
    '<section class="metrics" aria-label="Session totals">' + metric('Present', club.players.filter(p => p.status === 'present').length) +
    metric('Courts', courts.length + '/' + club.settings.courts) + metric('Waiting', queue.length) + metric('Finished', finished) + '</section>' +
    '<div class="play-grid"><section class="next-panel panel"><div class="section-head"><h2>Up next</h2><span class="pill neutral">' + queue.length + ' waiting</span></div>' +
    (draw ? '<div class="draw-preview" data-lineup="' + safe(draw.plans.map(plan => plan.teams.flat().join(',')).join('|')) + '">' +
      draw.plans.map(plan => '<div class="lineup"><div class="lineup-head"><strong>' + (plan.slot ? 'Court ' + plan.slot : 'First court to open') +
        '</strong><span>' + Math.round(plan.probability * 100) + '% / ' + (100 - Math.round(plan.probability * 100)) +
        '% win estimate</span></div><div class="lineup-teams">' +
        plan.teams.map(team => '<span>' + team.map(id => nameOf(club, id)).join(' + ') + '</span>').join(' <small>vs</small> ') +
        '</div><small>' + plan.partnerRepeats + ' repeat partners · ' + plan.opponentRepeats +
        ' repeat opponents · ' + plan.waitingPriority + '/4 from front of queue</small></div>').join('') + '</div>' :
      '<p class="lineup-empty">' + (queue.length < 4 ? 'Waiting for four available players.' : 'Waiting for players who fit this match format.') + '</p>') +
    '<div class="draw-controls"><label class="draw-format"><span>Match format</span><select data-setting="format">' +
      options(formats, club.settings.format) + '</select></label>' +
      iconButton('Shuffle teams', 'shuffle', draw ? '' : 'disabled') +
      (draw && slots.length ? iconButton('Assign courts', 'assign', '', true) : '') + '</div></section>' +
    '<section class="court-section"><div class="section-head"><h2>Live courts</h2>' + courtCount(club, 'play-court-count') + '</div>' +
    (courts.length ? '<div class="courts">' + courts.map(match => matchCard(club, match)).join('') + '</div>' :
      empty('Courts are open', 'Assign the upcoming lineup to start scoring.')) + pausedMatches(club) + '</section>' +
    '<section class="queue-panel"><div class="section-head"><h2>Queue</h2><span class="subtle">Available players</span></div>' +
    '<div class="queue-title"><span>Player</span><span>Games</span><span>Elo</span></div>' +
    (queue.length ? queue.map((p, i) => '<div class="queue-row"><span><small>' + (i + 1) + '</small>' + avatar(p) + '<strong>' + safe(p.name) +
      '</strong></span><span>' + p.today + '</span><span>' + p.rating + '</span></div>').join('') :
      '<p class="queue-empty">Nobody is waiting.</p>') + '</section></div>'
}

function players(club) {
  return heading('Players', 'Manage the roster and courtside attendance.', '<div class="player-actions">' +
    iconButton('Import roster', 'import') + iconButton('+ Add player', 'add', '', true) + '</div>') +
    '<div class="roster">' + (club.players.length ? club.players.map(p => {
      const playing = club.courts.some(match => match.teams.flat().includes(p.id))
      return '<article class="roster-row">' + avatar(p) + '<div class="roster-name"><button class="text-button" data-action="profile" data-id="' + p.id + '">' +
        safe(p.name) + '</button><small>' + labelGender(p.gender) + ' · ' + p.rating + ' Elo</small></div><span class="pill ' +
        (playing || p.status === 'present' ? 'connected' : 'neutral') + '">' + (playing ? 'Playing' : { present: 'Present', resting: 'Resting', out: 'Out' }[p.status]) +
        '</span>' + iconButton('Edit', 'edit', 'data-id="' + p.id + '"') + '</article>'
    }).join('') : empty('Add your first player', 'Create a roster and check players in for open play.')) + '</div>'
}

function periodMatches(club) {
  const limit = { week: 7, month: 30, year: 365 }[historyPeriod]
  return club.history.filter(match => !limit || match.ended >= Date.now() - limit * 86400000)
}

function periodControl() {
  return '<label class="range"><span>Period</span><select id="period">' + options({
    all: 'All time', week: 'Last 7 days', month: 'Last 30 days', year: 'Last year'
  }, historyPeriod) + '</select></label>'
}

function rankings(club) {
  const matches = periodMatches(club)
  const points = matches.reduce((sum, match) => sum + match.score[0] + match.score[1], 0)
  const length = matches.length ? Math.round(matches.reduce((sum, match) => sum + match.ended - match.started - (match.pausedMs || 0), 0) / matches.length / 60000) : 0
  const days = Array.from({ length: 7 }, (_, index) => {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    start.setDate(start.getDate() - (6 - index))
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    return { label: start.toLocaleDateString(undefined, { weekday: 'short' }), count: club.history.filter(m => m.ended >= +start && m.ended < +end).length }
  })
  const max = Math.max(1, ...days.map(d => d.count))
  const ranked = [...club.players].sort((a, b) => b.rating - a.rating || b.wins - a.wins || a.name.localeCompare(b.name))
  const participants = new Set(matches.flatMap(match => match.teams.flat())).size
  return heading('Rankings', 'Lifetime club Elo and session performance.', periodControl()) +
    '<section class="metrics">' + metric('Matches', matches.length) + metric('Players', participants) + metric('Points', points) + metric('Avg. duration', length + 'm') + '</section>' +
    '<div class="analytics-grid"><section class="panel"><div class="section-head"><h2>Leaderboard</h2><small>Lifetime Elo</small></div>' +
    (ranked.length ? ranked.map((p, i) => '<div class="rank-row"><span class="place">' + (i + 1) + '</span>' + avatar(p) +
      '<div class="roster-name"><button class="text-button" data-action="profile" data-id="' + p.id + '">' + safe(p.name) + '</button><small>' +
      division(p.rating) + (p.rankedGames < 10 ? ' · Provisional' : '') + ' · ' + p.wins + 'W / ' + p.losses + 'L</small></div><strong class="lime">' + p.rating +
      '</strong></div>').join('') : empty('No rankings yet', 'Ranked matches update players’ Elo automatically.')) +
    '</section><section class="panel"><div class="section-head"><h2>Matches by day</h2><small>Last 7 days</small></div><div class="chart">' +
    days.map(d => '<div><strong>' + d.count + '</strong><i style="--level:' + Math.round(d.count / max * 100) + '%"></i><small>' + d.label + '</small></div>').join('') +
    '</div></section></div>'
}

function history(club) {
  const matches = [...periodMatches(club)].reverse()
  return heading('History', 'Recorded results and rating changes.', periodControl()) +
    (matches.length ? matches.map(match => '<article class="panel history-match"><div class="court-head"><h3>Court ' + match.slot + '</h3><span>' +
      date(match.ended) + ' · ' + (match.ranked ? 'Ranked' : 'Casual') + ' · ' + formats[match.format] + '</span></div>' +
      match.teams.map((team, i) => '<div class="history-team ' + (i === match.winner ? 'won' : '') + '"><span>' + team.map(id =>
        nameOf(club, id) + (match.ranked && match.changes?.[id] ? ' <small>(' + (match.changes[id].after - match.changes[id].before > 0 ? '+' : '') +
        (match.changes[id].after - match.changes[id].before) + ')</small>' : '')).join(' &amp; ') + '</span><strong>' + match.score[i] + '</strong></div>').join('') +
      (match.overrides?.length ? '<small class="audit">' + match.overrides.map(override => 'Pairing override · ' + safe(override.reason)).join('<br>') + '</small>' : '') +
      '</article>').join('') : empty('No matches in this period', 'Saved scores and match records appear here.'))
}

function settings(club) {
  const s = club.settings
  const select = (title, key, values) => '<label>' + title + '<select name="' + key + '">' + options(values, s[key]) + '</select></label>'
  const number = (title, key) => '<label>' + title + '<input name="' + key + '" type="number" min="0" max="100" required value="' + s[key] + '"></label>'
  return heading('Settings', 'Court capacity, scoring and draw priorities.') +
    (cloud.active && cloud.club.conflict ? '<section class="panel conflict"><h2>Sync conflict</h2><p>Another device saved changes first. Export this device’s pending copy before reloading the shared club.</p>' +
      iconButton('Export pending copy', 'export') + iconButton('Reload shared club', 'recover') + '</section>' : '') +
    '<div class="settings-grid"><form id="settings-form" class="panel form"><div class="section-head"><h2>Match setup</h2>' +
    courtCount(club, 'settings-court-count') + '</div><div class="form-grid">' + select('Match format', 'format', formats) +
    select('Draw mode', 'mode', modes) + select('Scoring', 'scoring', { rally: 'Rally scoring', sideout: 'Side-out scoring' }) +
    select('Play to', 'target', { 11: 11, 15: 15, 21: 21 }) + select('Win by', 'winBy', { 1: 1, 2: 2 }) +
    '</div><label class="check"><input name="ranked" type="checkbox" ' + (s.ranked ? 'checked' : '') +
    '> Ranked matches update Elo</label><h2>Draw weights</h2><p>Set a weight to zero to turn off that priority.</p><div class="form-grid">' +
    number('Rating balance', 'strength') + number('Partner variety', 'partners') + number('Opponent variety', 'opponents') +
    number('Queue rotation', 'rotation') + '</div><label class="check"><input name="avoidSitOuts" type="checkbox" ' +
    (s.avoidSitOuts ? 'checked' : '') + '> Prefer players who sat out last draw</label><button class="button primary">Save settings</button></form>' +
    '<div><section class="panel form"><h2>Club data</h2><p>' + (cloud.active ? 'Changes sync to the shared club database.' : 'You’re viewing sample data stored on this device.') +
    '</p>' + iconButton(cloud.active ? 'Sign out of club' : 'Connect shared club', cloud.active ? 'disconnect' : 'connect') +
    iconButton('Export data', 'export') + iconButton(cloud.active ? 'Start new session' : 'Reset demo', cloud.active ? 'session' : 'reset') + '</section>' +
    '<section class="panel form"><h2>Install PickleHub</h2><p>Install for courtside access. The app shell and demo work offline after your first visit.</p>' +
    iconButton('Install app', 'install') + '</section></div></div>'
}

function showDialog(title, body) {
  dialog.innerHTML = '<div class="dialog-head"><h2>' + title + '</h2><button type="button" class="button small" data-action="close" aria-label="Close dialog">×</button></div>' + body
  if (!dialog.open) dialog.showModal()
}

function playerEditor(p) {
  const playing = p && state().courts.some(match => match.teams.flat().includes(p.id))
  const lockedGender = p && (playing || [...state().history, ...(state().paused || [])].some(match => match.teams.flat().includes(p.id)))
  showDialog(p ? 'Edit player' : 'Add player', '<form id="player-form" class="form" data-id="' + (p?.id || '') + '">' +
    '<label>Name<input name="name" required maxlength="50" value="' + safe(p?.name || '') + '" autofocus></label>' +
    '<div class="form-grid"><label>Gender<select name="gender" ' + (lockedGender ? 'disabled' : '') + '>' + options({ M: 'Male', F: 'Female' }, p?.gender || 'M') +
    '</select></label><label>Attendance<select name="status" ' + (playing ? 'disabled' : '') + '>' +
    options({ present: 'Present', resting: 'Resting', out: 'Checked out' }, p?.status || 'present') + '</select></label></div>' +
    (p ? '' : '<label>Starting Elo<input name="rating" type="number" required min="500" max="3000" value="1500"></label>') +
    '<button class="button primary">' + (p ? 'Save player' : 'Add to roster') + '</button></form>')
}

function addPlayer(club, name, gender, status = 'present', rating = 1500) {
  club.players.push({ id: crypto.randomUUID(), name, gender, status, rating,
    wins: 0, losses: 0, rankedGames: 0, today: 0, waitSince: Date.now(), sitOuts: 0 })
}

const rosterKey = name => name.trim().replace(/\s+/g, ' ').normalize('NFKC').toLowerCase()

function rosterImport() {
  importRows = []
  showDialog('Import roster', '<form id="import-roster-form" class="form"><p>Paste a list from Reclub or another source. Use one player name per line. You can include a gender as a second column, such as Alex, M.</p>' +
    '<label>Player list<textarea name="roster" rows="7" maxlength="12000" required autofocus placeholder="Alex, M&#10;Grace, F"></textarea></label>' +
    '<div class="form-message" role="status"></div><button class="button primary">Review players</button></form>')
}

function reviewImport(raw, form) {
  const known = new Set(state().players.map(player => rosterKey(player.name)))
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const genders = { m: 'M', male: 'M', f: 'F', female: 'F' }
  let skipped = 0
  if (lines.length > 100) {
    form.querySelector('.form-message').textContent = 'Import up to 100 players at a time.'
    return
  }
  const rows = []
  for (const line of lines) {
    if (/^name\s*[,\t]\s*gender$/i.test(line)) continue
    const parts = line.match(/^(.*)[,\t]\s*(M|F|Male|Female)$/i)
    const name = (parts ? parts[1] : line).trim()
    if (!name || name.length > 50) {
      form.querySelector('.form-message').textContent = 'Each player needs a name between 1 and 50 characters.'
      return
    }
    const key = rosterKey(name)
    if (known.has(key)) { skipped++; continue }
    known.add(key)
    rows.push({ name, gender: parts ? genders[parts[2].toLowerCase()] : '' })
  }
  if (!rows.length) {
    form.querySelector('.form-message').textContent = 'No new player names found. Existing names and duplicate rows were skipped.'
    return
  }
  importRows = rows
  showDialog('Review roster', '<form id="review-roster-form" class="form"><p>Imported players start checked out with 1500 Elo. ' +
    (skipped ? skipped + ' duplicate or existing ' + (skipped === 1 ? 'name skipped.' : 'names skipped.') : '') + '</p><div class="import-rows">' +
    rows.map((row, index) => '<label class="import-row"><span>' + safe(row.name) + '</span><select name="gender-' + index + '" required aria-label="Gender for ' +
      safe(row.name) + '">' + options({ '': 'Choose gender', M: 'Male', F: 'Female' }, row.gender) + '</select></label>').join('') +
    '</div><button class="button primary">Add ' + rows.length + (rows.length === 1 ? ' player' : ' players') + '</button></form>')
}

function profile(p) {
  const club = state()
  const matches = club.history.filter(m => m.teams.flat().includes(p.id))
  const partnerStats = new Map(), category = new Map()
  let differential = 0, streak = 0, longest = 0
  for (const m of matches) {
    const side = m.teams.findIndex(team => team.includes(p.id))
    const partner = m.teams[side].find(id => id !== p.id)
    const win = side === m.winner
    for (const [map, key] of [[partnerStats, partner], [category, m.format]]) {
      const stat = map.get(key) || [0, 0]
      stat[win ? 0 : 1]++
      map.set(key, stat)
    }
    differential += m.score[side] - m.score[1 - side]
    streak = win ? streak + 1 : 0
    longest = Math.max(longest, streak)
  }
  const ratingMoves = matches.filter(m => m.ranked && m.changes?.[p.id]).slice(-8)
  showDialog(safe(p.name), '<div class="profile"><p>' + division(p.rating) + ' · ' + p.rating + ' Elo' +
    (p.rankedGames < 10 ? ' · Provisional ' + p.rankedGames + '/10' : '') + '</p><div class="metrics">' +
    metric('Wins', p.wins) + metric('Losses', p.losses) + metric('Win rate', percent(winRate(p.wins, p.losses))) + metric('Point diff.', differential) +
    '</div><p>Current win streak ' + streak + ' · Longest ' + longest + '</p><h3>By format</h3>' +
    ([...category].map(([key, stats]) => '<div class="detail-line"><span>' + formats[key] + '</span><strong>' + percent(winRate(...stats)) + '</strong></div>').join('') || '<p>No results yet.</p>') +
    '<h3>Partner results</h3>' + ([...partnerStats].sort((a, b) => b[1][0] - a[1][0]).map(([id, stats]) =>
      '<div class="detail-line"><span>' + nameOf(club, id) + '</span><strong>' + stats[0] + 'W / ' + stats[1] + 'L · ' + percent(winRate(...stats)) + '</strong></div>').join('') || '<p>No results yet.</p>') +
    '<h3>Recent rating progression</h3>' + (ratingMoves.map(m => '<div class="detail-line"><span>' + date(m.ended) + '</span><strong>' +
      m.changes[p.id].before + ' → ' + m.changes[p.id].after + '</strong></div>').join('') || '<p>No ranked results yet.</p>') + '</div>')
}

function details(match) {
  const club = state()
  const chance = Math.round(match.probability * 100)
  showDialog('Court ' + match.slot, '<div class="profile"><p>' + formats[match.format] + ' · ' + (match.ranked ? 'Ranked' : 'Casual') +
    '</p><div class="detail-line"><span>Team Elo</span><strong>' + match.ratings.join(' / ') + '</strong></div>' +
    '<div class="detail-line"><span>Estimated win chances</span><strong>' + chance + '% / ' + (100 - chance) + '%</strong></div>' +
    '<div class="detail-line"><span>Recent teammate / opponent repeats</span><strong>' +
    (match.partnerRepeats ?? '—') + ' / ' + (match.opponentRepeats ?? '—') + '</strong></div>' +
    '<div class="detail-line"><span>From front of queue at draw</span><strong>' + (match.waitingPriority ?? '—') + '/4</strong></div>' +
    (match.overrides.length ? '<p>Override · ' + safe(match.overrides.at(-1).reason) + '</p>' : '') +
    (match.events.length || match.score.some(Boolean) ? '' : iconButton('Adjust teams', 'override', 'data-id="' + match.id + '"')) + '</div>')
}

function overrideEditor(match) {
  const club = state()
  const eligible = [...match.teams.flat().map(id => playerBy(club, id)), ...available(club)]
  const choices = Object.fromEntries(eligible.map(p => [p.id, p.name + ' · ' + p.gender]))
  showDialog('Adjust court ' + match.slot, '<form id="override-form" class="form" data-id="' + match.id + '"><div class="form-grid">' +
    match.teams.flat().map((id, index) => '<label>Team ' + (index < 2 ? 1 : 2) + ' · Player ' + (index % 2 + 1) +
    '<select name="p' + index + '">' + options(choices, id) + '</select></label>').join('') + '</div>' +
    '<label>Reason for change<textarea name="reason" required maxlength="200" rows="3"></textarea></label>' +
    '<div class="form-message" role="status"></div><button class="button primary">Save adjustment</button></form>')
}

function connectDialog() {
  showDialog('Connect shared club', '<form id="connect-form" class="form"><p>Enter the club’s organizer key to open the same roster and scores on this device.</p>' +
    '<label>Organizer key<input name="key" type="password" required autocomplete="current-password" autofocus></label>' +
    '<div class="form-message" role="status"></div><button class="button primary">Connect</button></form>')
}

function confirmAction(title, body, action) {
  showDialog(title, '<div class="profile"><p>' + body + '</p>' + iconButton('Confirm', action, '', true) + '</div>')
}

function exportData() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state(), null, 2)], { type: 'application/json' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: 'picklehub-' + new Date().toISOString().slice(0, 10) + '.json' })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

const actions = {
  shuffle: () => {
    const club = state()
    nextDraw(club, available(club), openSlots(club), true)
    render()
  },
  assign: () => {
    const club = state()
    const slots = openSlots(club)
    const key = drawKey(club, available(club), slots)
    if (!slots.length || pendingDraw?.key !== key || !pendingDraw.draw) {
      render()
      return notify('Review the updated lineup before assigning courts.')
    }
    const draw = pendingDraw.draw
    mutate(next => { assign(next, draw); return 'Courts assigned.' })
  },
  resume: id => mutate(club => {
    const match = club.paused?.find(item => item.id === id)
    const slot = match && resumeSlot(club, match)
    if (!slot) return false
    resumeMatch(club, match, slot)
    return 'Match resumed on Court ' + slot + '.'
  }),
  add: () => playerEditor(),
  import: rosterImport,
  edit: id => playerEditor(playerBy(state(), id)),
  profile: id => profile(playerBy(state(), id)),
  details: id => { const match = state().courts.find(m => m.id === id); if (match) details(match) },
  override: id => { const match = state().courts.find(m => m.id === id); if (match) overrideEditor(match) },
  score: (id, side) => {
    const before = state().courts.find(m => m.id === id)?.score[side]
    mutate(club => {
      const match = club.courts.find(m => m.id === id)
      if (!match) return false
      rally(match, Number(side))
    })
    if (state().courts.find(m => m.id === id)?.score[side] === before) return
    const score = screen.querySelectorAll('[data-match="' + CSS.escape(id) + '"] .score')[Number(side)]
    motion(score, [{ transform: 'scale(.91)', opacity: .65 }, { transform: 'scale(1.08)', opacity: 1 }, { transform: 'scale(1)' }],
      { duration: 220, easing: 'cubic-bezier(.2,.8,.3,1)' })
  },
  undo: id => mutate(club => {
    const match = club.courts.find(m => m.id === id)
    if (!match) return false
    undoRally(match)
    return 'Last rally undone.'
  }),
  finish: id => mutate(club => {
    const match = club.courts.find(m => m.id === id)
    const onDeck = !openSlots(club).length ? nextDraw(club, available(club), [])?.plans[0] : null
    if (!match || !finish(club, match)) return false
    if (onDeck) {
      const waiting = available(club).filter(p => !onDeck.teams.flat().includes(p.id)).map(p => p.id)
      rememberDraw(club, { plans: [{ ...onDeck, slot: match.slot }], waiting })
    }
    return 'Result saved. Players returned to the queue.'
  }),
  connect: connectDialog,
  disconnect: () => { cloud.disconnect(); pendingDraw = null; render() },
  close: () => dialog.close(),
  export: exportData,
  reset: () => confirmAction('Reset demo?', 'This replaces this device’s demo data with the original sample club.', 'confirm-reset'),
  'confirm-reset': () => { demo = demoClub(); localStorage.setItem(demoKey, JSON.stringify(demo)); pendingDraw = null; dialog.close(); render() },
  session: () => confirmAction('Start new session?', 'Today’s counts and queue order restart. Match history and ratings are retained.', 'confirm-session'),
  'confirm-session': () => {
    if (state().courts.length) return notify('Finish the active matches first.')
    dialog.close()
    mutate(club => {
      club.session = Date.now()
      club.round = 1
      club.lastDraw = null
      club.players.forEach(p => { p.today = 0; p.waitSince = club.session; p.sitOuts = 0 })
      return 'New session started.'
    })
  },
  recover: () => confirmAction('Reload shared club?', 'This discards the pending local edits. Export a copy first if you need them.', 'confirm-recover'),
  'confirm-recover': async () => {
    try { await cloud.recover(); syncError = ''; pendingDraw = null; dialog.close(); render() }
    catch (error) { notify(error.message) }
  },
  install: async () => {
    if (installEvent) { await installEvent.prompt(); installEvent = null }
    else showDialog('Install PickleHub', '<div class="profile"><p>On iPhone or iPad, open this page in Safari, tap Share, then Add to Home Screen. On Android or desktop, look for Install app in your browser menu.</p></div>')
  }
}

document.addEventListener('click', event => {
  const button = event.target.closest('[data-action]')
  if (button) actions[button.dataset.action]?.(button.dataset.id, button.dataset.side)
})
document.querySelector('#club-button').addEventListener('click', () => {
  if (cloud.active) location.hash = 'settings'
  else connectDialog()
})
document.addEventListener('change', event => {
  if (event.target.id === 'period') { historyPeriod = event.target.value; render(); document.querySelector('#period')?.focus() }
  const setting = event.target.dataset.setting
  if (setting === 'format') mutate(club => { club.settings.format = event.target.value })
  if (setting === 'courts') {
    const count = Number(event.target.value)
    const id = event.target.id
    const form = event.target.form
    const draft = form ? new FormData(form) : null
    mutate(club => {
      const closed = setCourtCount(club, count)
      return closed ? closed + (closed === 1 ? ' match paused. Its score was saved.' : ' matches paused. Their scores were saved.') : undefined
    })
    if (draft) {
      for (const field of document.querySelector('#settings-form').elements) {
        if (field.type === 'checkbox') field.checked = draft.has(field.name)
        else if (draft.has(field.name)) field.value = draft.get(field.name)
      }
    }
    document.getElementById(id)?.focus({ preventScroll: true })
  }
})
document.addEventListener('submit', async event => {
  const form = event.target
  event.preventDefault()
  const data = new FormData(form)
  if (form.id === 'settings-form') {
    mutate(club => {
      for (const name of ['format', 'mode', 'scoring']) club.settings[name] = data.get(name)
      for (const name of ['target', 'winBy', 'strength', 'partners', 'opponents', 'rotation']) club.settings[name] = Number(data.get(name))
      for (const name of ['ranked', 'avoidSitOuts']) club.settings[name] = data.has(name)
      return 'Settings saved.'
    })
  }
  if (form.id === 'player-form') {
    const name = String(data.get('name')).trim()
    if (!name) return notify('Enter a player name.')
    dialog.close()
    mutate(club => {
      const player = playerBy(club, form.dataset.id)
      if (player) {
        player.name = name
        if (data.has('gender')) player.gender = data.get('gender')
        if (data.has('status') && player.status !== data.get('status')) {
          player.status = data.get('status')
          if (player.status === 'present') player.waitSince = Date.now()
        }
        return 'Player updated.'
      }
      addPlayer(club, name, data.get('gender'), data.get('status'), Number(data.get('rating')))
      return 'Player added.'
    })
  }
  if (form.id === 'import-roster-form') reviewImport(String(data.get('roster')), form)
  if (form.id === 'review-roster-form') {
    const rows = importRows.map((row, index) => ({ ...row, gender: data.get('gender-' + index) }))
    if (rows.some(row => !['M', 'F'].includes(row.gender))) return
    mutate(club => {
      const known = new Set(club.players.map(player => rosterKey(player.name)))
      const additions = rows.filter(row => !known.has(rosterKey(row.name)))
      additions.forEach(row => addPlayer(club, row.name, row.gender, 'out'))
      dialog.close()
      importRows = []
      return additions.length ? additions.length + (additions.length === 1 ? ' player imported.' : ' players imported.') : 'These players are already on the roster.'
    })
  }
  if (form.id === 'override-form') {
    const current = state()
    const match = current.courts.find(m => m.id === form.dataset.id)
    const players = [0, 1, 2, 3].map(i => data.get('p' + i))
    const reason = String(data.get('reason')).trim()
    const eligible = new Set([...(match?.teams.flat() || []), ...available(current).map(p => p.id)])
    const teams = [players.slice(0, 2), players.slice(2)]
    const error = !match || match.events.length || match.score.some(Boolean) ? 'This court can no longer be edited.' :
      !reason || new Set(players).size !== 4 || players.some(id => !eligible.has(id)) || !validTeams(teams, current, match.format) ?
        'Choose four eligible players who match the format and enter a reason.' : ''
    if (error) { form.querySelector('.form-message').textContent = error; return }
    dialog.close()
    mutate(club => {
      const live = club.courts.find(m => m.id === form.dataset.id)
      const change = { at: Date.now(), reason, oldTeams: live.teams, teams }
      for (const id of live.teams.flat()) if (!players.includes(id)) playerBy(club, id).waitSince = Date.now()
      live.teams = teams
      live.ratings = teams.map(team => ratingOf(club, team))
      live.probability = expected(...live.ratings)
      live.partnerRepeats = null
      live.opponentRepeats = null
      live.waitingPriority = null
      live.overrides.push(change)
      club.audit.push({ ...change, matchId: live.id })
      return 'Teams adjusted and logged.'
    })
  }
  if (form.id === 'connect-form') {
    const button = form.querySelector('button')
    button.disabled = true
    try { await cloud.connect(String(data.get('key')).trim()); pendingDraw = null; dialog.close(); render(); void sync() }
    catch (error) { form.querySelector('.form-message').textContent = error.message; button.disabled = false }
  }
})

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0) })
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installEvent = event })
window.addEventListener('online', sync)
setInterval(sync, 4000)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
render()
void sync()
