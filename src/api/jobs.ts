import { addDays, isoDay } from '../core/dates.ts'
import type { Db } from './db.ts'
import { MetaError, type MetaClient } from './meta.ts'
import { competitors, EMPTY_BRAND, uid, upsertLibrary, upsertPerformance, upsertReels } from './store.ts'

export const JOB_KINDS = ['library', 'performance', 'reels'] as const
export type JobKind = (typeof JOB_KINDS)[number]
export interface Job { id: string; kind: JobKind; status: 'queued' | 'running' | 'done' | 'failed'; attempts: number; message: string; created_at: string; finished_at: string | null }

const MAX_ATTEMPTS = 4
/** A job running longer than this belonged to a server that stopped, so another may take it over. */
const STUCK_MS = 15 * 60_000

/** One open job of a kind per workspace is enough; asking again returns the one already waiting. */
export async function enqueue(db: Db, ws: string, kind: JobKind, now: Date): Promise<string> {
  const row = await db.get<{ id: string }>(`INSERT INTO jobs (id, ws, kind, status, run_at, created_at) VALUES ($1, $2, $3, 'queued', $4, $4)
    ON CONFLICT (ws, kind) WHERE status IN ('queued', 'running') DO UPDATE SET kind = excluded.kind RETURNING id`, uid(), ws, kind, now.toISOString())
  return row!.id
}

/** Queues each sync once per UTC day for every non-demo workspace. */
export async function enqueueDaily(db: Db, now: Date, kinds: JobKind[]): Promise<void> {
  for (const kind of kinds)
    for (const { id } of await db.all<{ id: string }>('SELECT id FROM workspaces w WHERE NOT demo AND NOT EXISTS (SELECT 1 FROM jobs WHERE ws = w.id AND kind = $1 AND created_at >= $2)', kind, `${isoDay(now)}T00:00:00Z`))
      await enqueue(db, id, kind, now)
}

async function perform(db: Db, meta: MetaClient, ws: string, kind: JobKind, now: Date): Promise<string> {
  const brand = { ...EMPTY_BRAND, ...(await db.get<{ brand: object }>('SELECT brand FROM workspaces WHERE id = $1', ws))!.brand }
  if (kind === 'performance') {
    const today = isoDay(now)
    const latest = (await db.get<{ d: string | null }>('SELECT max(m.date) AS d FROM metrics m JOIN own_ads o ON o.id = m.ad_id WHERE o.ws = $1', ws))?.d
    // Reach back 7 days past the last sync to pick up late conversions.
    const since = latest ? addDays(latest, -7) : addDays(today, -60)
    const r = await upsertPerformance(db, ws, brand, await meta.insights(since, today))
    return `Read ${r.days} ad-days across ${r.ads} ads since ${since}.`
  }
  if (kind === 'reels') {
    const accounts = (await competitors(db, ws)).filter((c) => c.handle)
    if (!accounts.length) return 'No competitor has an Instagram handle yet.'
    let added = 0
    const failed: string[] = []
    for (const c of accounts) {
      try {
        added += (await upsertReels(db, ws, brand, c.id, await meta.reels(c.handle!))).added
      } catch (e) {
        // A renamed or personal account should not stop the others. A bad token or throttling should.
        if (!(e instanceof MetaError) || !e.missing) throw e
        failed.push(`@${c.handle}`)
      }
    }
    return `${added} new reels from ${accounts.length - failed.length} accounts.${failed.length ? ` Not found as a business account: ${failed.join(', ')}.` : ''}`
  }
  const tracked = (await competitors(db, ws)).filter((c) => c.pageId)
  if (!tracked.length) return 'No competitor has a Facebook page ID yet.'
  let added = 0
  let updated = 0
  for (const c of tracked) {
    const r = await upsertLibrary(db, ws, brand, c.id, await meta.libraryAds(c.pageId!, c.country))
    await db.run('UPDATE competitors SET synced_at = $1 WHERE id = $2', now.toISOString(), c.id)
    added += r.added
    updated += r.updated
  }
  return `${added} new ads and ${updated} refreshed across ${tracked.length} competitors.`
}

/** Runs everything due. Claiming with SKIP LOCKED lets several servers share the queue. Returns when to look again, or null. */
export async function runDue(db: Db, meta: MetaClient | null, now: () => Date): Promise<Date | null> {
  for (;;) {
    const t = now()
    const job = await db.get<{ id: string; ws: string; kind: JobKind; attempts: number }>(`UPDATE jobs SET status = 'running', attempts = attempts + 1, started_at = $1 WHERE id = (
      SELECT id FROM jobs WHERE (status = 'queued' AND run_at <= $1) OR (status = 'running' AND started_at < $2) ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, ws, kind, attempts`, t.toISOString(), new Date(t.getTime() - STUCK_MS).toISOString())
    if (!job) break
    try {
      if (!meta) throw new MetaError('Meta is not connected. Set META_ACCESS_TOKEN on the server.', false)
      const message = await perform(db, meta, job.ws, job.kind, now())
      await db.run("UPDATE jobs SET status = 'done', message = $1, finished_at = $2 WHERE id = $3", message, now().toISOString(), job.id)
    } catch (e) {
      const message = e instanceof MetaError ? e.message : 'The sync stopped on an unexpected error. See the server log.'
      if (!(e instanceof MetaError)) console.error(`job ${job.id}`, e)
      if (e instanceof MetaError && e.retryable && job.attempts < MAX_ATTEMPTS)
        await db.run("UPDATE jobs SET status = 'queued', message = $1, run_at = $2 WHERE id = $3", message, new Date(now().getTime() + 60_000 * 4 ** (job.attempts - 1)).toISOString(), job.id)
      else
        await db.run("UPDATE jobs SET status = 'failed', message = $1, finished_at = $2 WHERE id = $3", message, now().toISOString(), job.id)
    }
  }
  const next = await db.get<{ at: Date | null }>(`SELECT min(CASE status WHEN 'queued' THEN run_at ELSE started_at + interval '15 minutes 1 second' END) AS at FROM jobs WHERE status IN ('queued', 'running')`)
  return next?.at ?? null
}
