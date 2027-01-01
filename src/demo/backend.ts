/**
 * On-device demo: the real PickleHub API running in the browser on SQLite (sql.js), saved in IndexedDB.
 * Loaded only when someone taps "Try the demo", so the normal app never downloads it.
 */
import initSqlJs, { type Database } from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url'
import migration from '../../migrations/0001_init.sql?raw'
import signups from '../../migrations/0002_club_signups.sql?raw'
import members from '../../migrations/0003_members.sql?raw'
import chatLevels from '../../migrations/0004_chat_levels.sql?raw'
import tournaments from '../../migrations/0005_tournaments.sql?raw'
import events from '../../migrations/0006_events.sql?raw'
import fixedPts from '../../migrations/0007_fixed_points.sql?raw'
import starCache from '../../migrations/0008_star_cache.sql?raw'
import linkInvites from '../../migrations/0009_link_invites.sql?raw'
import kudos from '../../migrations/0010_kudos.sql?raw'
import { handle } from '@/server/api'
import { seedDemo } from './seed'
import { sqljsDb } from './sqljs'

const IDB = 'picklehub-demo', STORE = 'db', KEY = 'main'
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
  })
}
async function load(): Promise<Uint8Array | null> {
  const d = await idb()
  return new Promise(res => { const r = d.transaction(STORE).objectStore(STORE).get(KEY); r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null) })
}
async function save(bytes: Uint8Array | null) {
  const d = await idb()
  await new Promise<void>(res => { const t = d.transaction(STORE, 'readwrite'); const s = t.objectStore(STORE); if (bytes) s.put(bytes, KEY); else s.delete(KEY); t.oncomplete = () => res(); t.onerror = () => res() })
}

let ready: Promise<{ db: Database; handle: (r: Request) => Promise<Response> }> | null = null
let saveTimer: ReturnType<typeof setTimeout> | undefined

export function demoBackend() {
  ready ??= (async () => {
    const SQL = await initSqlJs({ locateFile: () => wasmUrl })
    const bytes = await load()
    const db = bytes ? new SQL.Database(bytes) : new SQL.Database()
    if (!bytes) db.exec(migration)
    db.exec(signups)
    db.run('CREATE TABLE IF NOT EXISTS demo_meta (key TEXT PRIMARY KEY, value TEXT)')
    // 0003 adds columns, which can only run once
    if (!db.exec("SELECT 1 FROM demo_meta WHERE key = 'm0003'").length) { db.exec(members); db.run("INSERT INTO demo_meta VALUES ('m0003', '1')") }
    if (!db.exec("SELECT 1 FROM demo_meta WHERE key = 'm0004'").length) { db.exec(chatLevels); db.run("INSERT INTO demo_meta VALUES ('m0004', '1')") }
    // 0005 only makes a table if it is missing, so it is safe to run every time
    db.exec(tournaments)
    // 0006 too: two new tables, made only if missing
    db.exec(events)
    // 0007 adds a column, so once only
    if (!db.exec("SELECT 1 FROM demo_meta WHERE key = 'm0007'").length) { db.exec(fixedPts); db.run("INSERT INTO demo_meta VALUES ('m0007', '1')") }
    // 0008 only makes a table if it is missing
    db.exec(starCache)
    // 0009 adds a column, so once only
    if (!db.exec("SELECT 1 FROM demo_meta WHERE key = 'm0009'").length) { db.exec(linkInvites); db.run("INSERT INTO demo_meta VALUES ('m0009', '1')") }
    // 0010 only makes a table if it is missing
    db.exec(kudos)
    const DB = sqljsDb(db)
    const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => void save(db.export()), 250) }
    return {
      db,
      handle: async (req: Request) => {
        const res = await handle(req, { DB })
        if (req.method !== 'GET') persist()
        return res
      },
    }
  })()
  return ready
}

/** Builds the demo club the first time and returns its owner code. */
export async function startDemo(): Promise<string> {
  const { db } = await demoBackend()
  const existing = db.exec("SELECT value FROM demo_meta WHERE key = 'owner_code'")
  if (existing.length && existing[0].values.length) return String(existing[0].values[0][0])
  const { ownerCode } = await seedDemo(sqljsDb(db), Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Manila')
  db.run("INSERT OR REPLACE INTO demo_meta VALUES ('owner_code', ?)", [ownerCode])
  await save(db.export())
  return ownerCode
}

/** Wipes the demo club from this device. */
export async function resetDemo() {
  if (ready) (await ready).db.close()
  ready = null
  await save(null)
}
