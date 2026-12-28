import { PGlite, types, type PGliteOptions, type Transaction } from '@electric-sql/pglite'
import type { Db, Param, Queries } from './db.ts'

/** Postgres compiled to WebAssembly: used by the tests, the preview, and local runs without a DATABASE_URL. */
export async function openPglite(options: PGliteOptions = {}): Promise<Db> {
  const pg = await PGlite.create({ ...options, parsers: { [types.DATE]: (v: string) => v } })
  const wrap = (t: PGlite | Transaction): Queries => ({
    all: async <T>(sql: string, ...p: Param[]) => (await t.query<T>(sql, p)).rows,
    get: async <T>(sql: string, ...p: Param[]) => (await t.query<T>(sql, p)).rows[0],
    run: async (sql, ...p) => (await t.query(sql, p)).affectedRows ?? 0,
  })
  return { ...wrap(pg), tx: (fn) => pg.transaction((t) => fn({ ...wrap(t), exec: async (sql) => { await t.exec(sql) } })) as Promise<never> }
}
