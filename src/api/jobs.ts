import { addDays, isoDay } from '../core/dates.ts'
import type { Db } from './db.ts'
import { MetaError, type MetaClient } from './meta.ts'
import { competitors, EMPTY_BRAND, uid, upsertLibrary, upsertPerformance } from './store.ts'

export const JOB_KINDS = ['library', 'performance'] as const
export type JobKind = (typeof JOB_KINDS)[number]
export interface Job { id: string; kind: JobKind; status: 'queued' | 'running' | 'done' | 'failed'; attempts: number; message: string; created_at: string; finished_at: string | null }

const MAX_ATTEMPTS = 4

/** One pending job of a kind per workspace is enough; asking again returns the one already waiting. */
export function enqueue(db: Db, ws: string, kind: JobKind, now: Date): string {
  const open = db.get<{ id: string }>("SELECT id FROM jobs WHERE ws = ? AND kind = ? AND status IN ('queued','running')", ws, kind)
  if (open) return open.id
  const id = uid()
  db.run("INSERT INTO jobs (id, ws, kind, status, run_at, created_at) VALUES (?,?,?,'queued',?,?)", id, ws, kind, now.toISOString(), now.toISOString())
  return id
}

/** Queues each sync once per UTC day for every non-demo workspace. */
export function enqueueDaily(db: Db, now: Date, kinds: JobKind[]): void {
  for (const { id } of db.all<{ id: string }>('SELECT id FROM workspaces WHERE demo = 0'))
    for (const kind of kinds)
      if (!db.get('SELECT 1 FROM jobs WHERE ws = ? AND kind = ? AND created_at >= ?', id, kind, isoDay(now))) enqueue(db, id, kind, now)
}

/** A crash leaves jobs marked running, so put them back in the queue at start. */
export const recover = (db: Db) => db.run("UPDATE jobs SET status = 'queued' WHERE status = 'running'")

async function perform(db: Db, meta: MetaClient, ws: string, kind: JobKind, now: Date): Promise<string> {
  const row = db.get<{ brand: string }>('SELECT brand FROM workspaces WHERE id = ?', ws)!
  const brand = { ...EMPTY_BRAND, ...JSON.parse(row.brand) }
  if (kind === 'performance') {
    const today = isoDay(now)
    const latest = db.get<{ d: string | null }>('SELECT max(m.date) d FROM metrics m JOIN own_ads o ON o.id = m.ad_id WHERE o.ws = ?', ws)?.d
    // Reach back 7 days past the last sync to pick up late conversions.
    const since = latest ? addDays(latest, -7) : addDays(today, -60)
    const r = upsertPerformance(db, ws, brand, await meta.insights(since, today))
    return `Read ${r.days} ad-days across ${r.ads} ads since ${since}.`
  }
  const tracked = competitors(db, ws).filter((c) => c.pageId)
  if (!tracked.length) return 'No competitor has a Facebook page ID yet.'
  let added = 0
  let updated = 0
  for (const c of tracked) {
    const r = upsertLibrary(db, ws, brand, c.id, await meta.libraryAds(c.pageId!, c.country))
    db.run('UPDATE competitors SET synced_at = ? WHERE id = ?', now.toISOString(), c.id)
    added += r.added
    updated += r.updated
  }
  return `${added} new ads and ${updated} refreshed across ${tracked.length} competitors.`
}

export async function runDue(db: Db, meta: MetaClient | null, now: () => Date): Promise<void> {
  for (;;) {
    const job = db.get<{ id: string; ws: string; kind: JobKind; attempts: number }>(
      "SELECT id, ws, kind, attempts FROM jobs WHERE status = 'queued' AND run_at <= ? ORDER BY run_at LIMIT 1", now().toISOString())
    if (!job) return
    const attempts = job.attempts + 1
    db.run("UPDATE jobs SET status = 'running', attempts = ? WHERE id = ?", attempts, job.id)
    try {
      if (!meta) throw new MetaError('Meta is not connected. Set META_ACCESS_TOKEN on the server.', false)
      const message = await perform(db, meta, job.ws, job.kind, now())
      db.run("UPDATE jobs SET status = 'done', message = ?, finished_at = ? WHERE id = ?", message, now().toISOString(), job.id)
    } catch (e) {
      const message = e instanceof MetaError ? e.message : 'The sync stopped on an unexpected error. See the server log.'
      if (!(e instanceof MetaError)) console.error(`job ${job.id}`, e)
      if (e instanceof MetaError && e.retryable && attempts < MAX_ATTEMPTS)
        db.run("UPDATE jobs SET status = 'queued', message = ?, run_at = ? WHERE id = ?", message, new Date(now().getTime() + 60_000 * 4 ** (attempts - 1)).toISOString(), job.id)
      else
        db.run("UPDATE jobs SET status = 'failed', message = ?, finished_at = ? WHERE id = ?", message, now().toISOString(), job.id)
    }
  }
}
