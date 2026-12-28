import pg from 'pg'
import type { Db, Param, Queries } from '../src/api/db.ts'

// Keep calendar days as text. Parsed as dates they would shift with the server's time zone.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v)

/** Connects to Neon, or any Postgres. No session state is used, so Neon's pooled address works. */
export function openPostgres(connectionString: string): Db & { close(): Promise<void> } {
  const pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000 })
  // Neon closes idle connections when it scales to zero. The pool replaces them, so this must not crash the server.
  pool.on('error', (e) => console.error('postgres: idle connection closed:', e.message))
  const wrap = (c: pg.Pool | pg.PoolClient): Queries => ({
    all: async <T>(sql: string, ...p: Param[]) => (await c.query(sql, p)).rows as T[],
    get: async <T>(sql: string, ...p: Param[]) => (await c.query(sql, p)).rows[0] as T | undefined,
    run: async (sql, ...p) => (await c.query(sql, p)).rowCount ?? 0,
  })
  return {
    ...wrap(pool),
    async tx(fn) {
      const c = await pool.connect()
      let broken: Error | undefined
      try {
        await c.query('BEGIN')
        const out = await fn({ ...wrap(c), exec: async (sql) => { await c.query(sql) } })
        await c.query('COMMIT')
        return out
      } catch (e) {
        await c.query('ROLLBACK').catch((r: Error) => { broken = r })
        throw e
      } finally {
        c.release(broken)
      }
    },
    close: () => pool.end(),
  }
}
