import { describe, expect, it } from 'vitest'
import { MetaClient, MetaError } from '../src/api/meta.ts'
import { enqueue, enqueueDaily, runDue } from '../src/api/jobs.ts'
import { ownAds } from '../src/api/store.ts'
import { DEMO_BRAND } from '../src/demo/seed.ts'
import { NOW, setup } from './helpers.ts'

type Handler = (url: URL) => { status?: number; body: unknown }
function client(handler: Handler, seen: { url: URL; auth: string | null }[] = []) {
  return new MetaClient({
    token: 'secret', adAccountId: '99', version: 'v26.0', base: 'https://graph.test',
    fetch: (async (input: URL, init: RequestInit) => {
      const url = new URL(input)
      seen.push({ url, auth: new Headers(init.headers).get('authorization') })
      const { status = 200, body } = handler(url)
      return new Response(JSON.stringify(body), { status })
    }) as typeof fetch,
  })
}

describe('MetaClient', () => {
  it('reads both media types, follows pages and never puts the token in a URL', async () => {
    const seen: { url: URL; auth: string | null }[] = []
    const c = client((url) => {
      if (url.searchParams.get('media_type') === 'VIDEO') return { body: { data: [] } }
      if (url.searchParams.has('after')) return { body: { data: [{ id: '2', ad_delivery_start_time: '2027-01-02', ad_creative_bodies: ['b'] }] } }
      return { body: { data: [{ id: '1', ad_delivery_start_time: '2027-01-01T08:00:00', ad_creative_bodies: ['a', 'a', 'c'], ad_snapshot_url: 'https://facebook.com/?access_token=secret' }], paging: { next: 'https://graph.test/v26.0/ads_archive?after=x&access_token=secret' } } }
    }, seen)
    const ads = await c.libraryAds('123456', 'IE')
    expect(ads.map((a) => [a.externalId, a.startedOn, a.variants])).toEqual([['1', '2027-01-01', 2], ['2', '2027-01-02', 1]])
    expect(JSON.stringify(ads)).not.toContain('secret')
    expect(seen.every((s) => !s.url.href.includes('secret') && s.auth === 'Bearer secret')).toBe(true)
  })
  it('refuses a next page on another host', async () => {
    await expect(client(() => ({ body: { data: [], paging: { next: 'https://evil.test/x' } } })).libraryAds('1', 'IE')).rejects.toThrow('unexpected next page')
  })
  it('counts one purchase type, not the overlapping ones', async () => {
    const c = client((url) => url.pathname.endsWith('/ads')
      ? { body: { data: [{ id: '7', creative: { title: 'T', body: 'B' } }] } }
      : { body: { data: [{ ad_id: '7', ad_name: 'Ad', date_start: '2027-01-10', spend: '500.5', impressions: '1000', reach: '900', inline_link_clicks: '20', actions: [{ action_type: 'purchase', value: '3' }, { action_type: 'omni_purchase', value: '3' }, { action_type: 'video_view', value: '250' }] }] } })
    expect((await c.insights('2027-01-01', '2027-01-15'))[0]).toMatchObject({ purchases: 3, spend: 500.5, plays3s: 250, headline: 'T' })
  })
  it('marks throttling retryable and a dead token not', async () => {
    const fail = (code: number) => client(() => ({ status: 400, body: { error: { code, message: 'x' } } })).libraryAds('1', 'IE').catch((e: MetaError) => e)
    expect(await fail(17)).toMatchObject({ retryable: true })
    expect(await fail(190)).toMatchObject({ retryable: false })
  })
})

describe('jobs', () => {
  const W = '00000000-0000-4000-8000-000000000001'
  async function world() {
    const { db } = await setup()
    await db.run('INSERT INTO users VALUES ($1, $2, $3, $4)', W, 'a@b.c', 'x', NOW.toISOString())
    await db.run('INSERT INTO workspaces VALUES ($1, $1, $2::jsonb, false)', W, JSON.stringify(DEMO_BRAND))
    const job = async () => (await db.get<{ status: string; attempts: number; run_at: Date; message: string }>('SELECT * FROM jobs ORDER BY created_at DESC LIMIT 1'))!
    return { db, job }
  }
  const good = () => client((url) => url.pathname.endsWith('/ads') ? { body: { data: [] } } : { body: { data: [{ ad_id: '7', ad_name: 'Sick of plastic', date_start: '2027-01-10', spend: '5', impressions: '10' }] } })
  it('imports performance and stores it', async () => {
    const { db, job } = await world()
    await enqueue(db, W, 'performance', NOW)
    expect(await runDue(db, good(), () => NOW)).toBeNull()
    expect(await job()).toMatchObject({ status: 'done' })
    expect((await ownAds(db, W))[0]).toMatchObject({ name: 'Sick of plastic', angle: 'steel', hook: 'pain' })
  })
  it('retries with growing delays, then gives up', async () => {
    const { db, job } = await world()
    await enqueue(db, W, 'performance', NOW)
    const down = client(() => ({ status: 500, body: {} }))
    let t = NOW
    const waits: number[] = []
    for (let next: Date | null = NOW; next;) {
      next = await runDue(db, down, () => t)
      if (next) { waits.push((next.getTime() - t.getTime()) / 60_000); t = next }
    }
    expect(waits).toEqual([1, 4, 16])
    expect(await job()).toMatchObject({ status: 'failed', attempts: 4 })
  })
  it('does not stack duplicates or repeat daily jobs', async () => {
    const { db } = await world()
    const ids = await Promise.all([1, 2, 3].map(() => enqueue(db, W, 'library', NOW)))
    expect(new Set(ids).size).toBe(1)
    await db.run("UPDATE jobs SET status = 'done'")
    await enqueueDaily(db, NOW, ['library'])
    expect(await db.all('SELECT 1 FROM jobs')).toHaveLength(1)
  })
  it('takes over a job whose server stopped, but not one still running', async () => {
    const { db, job } = await world()
    await enqueue(db, W, 'performance', NOW)
    await db.run("UPDATE jobs SET status = 'running', started_at = $1", NOW.toISOString())
    const next = await runDue(db, good(), () => NOW)
    expect((await job()).status).toBe('running')
    await runDue(db, good(), () => next!)
    expect((await job()).status).toBe('done')
  })
})
