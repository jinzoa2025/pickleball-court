import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { adaptSqlite, type DB } from '@/server/db'

/** A fresh in-memory D1 stand-in with the PickleHub migrations applied. */
export function testDb(): DB & { raw: DatabaseSync } {
  const d = new DatabaseSync(':memory:')
  for (const f of ['0001_init.sql', '0002_club_signups.sql', '0003_members.sql', '0004_chat_levels.sql', '0005_tournaments.sql', '0006_events.sql', '0007_fixed_points.sql', '0008_star_cache.sql', '0009_link_invites.sql', '0010_kudos.sql']) d.exec(readFileSync(new URL(`../../migrations/${f}`, import.meta.url), 'utf8'))
  const db = adaptSqlite({
    query: (sql, p) => d.prepare(sql).all(...(p as never[])) as Record<string, unknown>[],
    run: (sql, p) => Number(d.prepare(sql).run(...(p as never[])).changes),
    exec: sql => d.exec(sql),
  })
  return Object.assign(db, { raw: d })
}

/** Same database, but every read waits a moment, so parallel requests really interleave like two phones at once. */
export function jitterDb(db: DB, onBatchError?: (e: unknown) => void): DB {
  const wait = () => new Promise(r => setTimeout(r, Math.random() * 4))
  const wrap = (s: ReturnType<DB['prepare']>): ReturnType<DB['prepare']> => ({
    bind: (...v: unknown[]) => wrap(s.bind(...v)),
    first: async <T,>() => { await wait(); return s.first<T>() },
    all: async <T,>() => { await wait(); return s.all<T>() },
    run: async () => { await wait(); return s.run() },
    _inner: s,
  } as never)
  return {
    prepare: sql => wrap(db.prepare(sql)),
    batch: async stmts => { await wait(); try { return await db.batch(stmts.map(x => (x as unknown as { _inner: never })._inner)) } catch (e) { onBatchError?.(e); throw e } },
  }
}

/** Holds the first write until a second write has gone through, to force a lost update race. */
export function raceDb(db: DB, onBatchError: (e: unknown) => void): DB {
  let release!: () => void
  const second = new Promise<void>(r => (release = r))
  let n = 0
  return {
    prepare: sql => db.prepare(sql),
    batch: async stmts => {
      const mine = n++
      if (mine === 0) await second
      try { return await db.batch(stmts) } catch (e) { onBatchError(e); throw e } finally { if (mine === 1) release() }
    },
  }
}
