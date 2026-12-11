import type { Database } from 'sql.js'
import { adaptSqlite, type DB } from '@/server/db'

/** Wraps a sql.js database so the server code can use it like Cloudflare D1. */
export function sqljsDb(d: Database): DB {
  return adaptSqlite({
    query(sql, params) {
      const s = d.prepare(sql)
      try {
        s.bind(params as never)
        const out: Record<string, unknown>[] = []
        while (s.step()) out.push(s.getAsObject() as Record<string, unknown>)
        return out
      } finally { s.free() }
    },
    run(sql, params) { d.run(sql, params as never); return d.getRowsModified() },
    exec(sql) { d.exec(sql) },
  })
}
