import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { Db } from '../src/api/db.ts'

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const raw = new DatabaseSync(path)
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000')
  const cache = new Map<string, StatementSync>()
  const prepare = (sql: string) => {
    let s = cache.get(sql)
    if (!s) cache.set(sql, (s = raw.prepare(sql)))
    return s
  }
  return {
    all: <T>(sql: string, ...p: (string | number | null)[]) => prepare(sql).all(...p) as T[],
    get: <T>(sql: string, ...p: (string | number | null)[]) => prepare(sql).get(...p) as T | undefined,
    run: (sql, ...p) => Number(prepare(sql).run(...p).changes),
    exec: (sql) => raw.exec(sql),
  }
}
