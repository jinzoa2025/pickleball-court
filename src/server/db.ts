/** The part of Cloudflare D1's API that PickleHub uses. D1 itself, node:sqlite (tests) and sql.js (on-device demo) all fit it. */
export interface Stmt {
  bind(...values: unknown[]): Stmt
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<{ meta: { changes?: number } }>
}
export interface DB {
  prepare(sql: string): Stmt
  /** Runs all statements as one transaction: all of them apply or none do. */
  batch(statements: Stmt[]): Promise<unknown[]>
}

/** A synchronous SQLite connection (node:sqlite or sql.js) wrapped to look like D1. */
export interface SyncSqlite {
  query(sql: string, params: unknown[]): Record<string, unknown>[]
  run(sql: string, params: unknown[]): number
  exec(sql: string): void
}

export function adaptSqlite(s: SyncSqlite): DB {
  const norm = (v: unknown[]) => v.map(x => (x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x))
  class S implements Stmt {
    constructor(readonly sql: string, readonly params: unknown[] = []) {}
    bind(...values: unknown[]) { return new S(this.sql, norm(values)) }
    async first<T>() { return (s.query(this.sql, this.params)[0] as T) ?? null }
    async all<T>() { return { results: s.query(this.sql, this.params) as T[] } }
    async run() { return { meta: { changes: s.run(this.sql, this.params) } } }
  }
  return {
    prepare: sql => new S(sql),
    async batch(statements) {
      s.exec('BEGIN')
      try {
        const out = statements.map(st => {
          const x = st as S
          return /^\s*(select|with)\b/i.test(x.sql) ? { results: s.query(x.sql, x.params) } : { meta: { changes: s.run(x.sql, x.params) } }
        })
        s.exec('COMMIT')
        return out
      } catch (e) {
        s.exec('ROLLBACK')
        throw e
      }
    },
  }
}
