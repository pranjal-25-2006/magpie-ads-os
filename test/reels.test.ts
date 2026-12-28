import { describe, expect, it } from 'vitest'
import { MetaClient } from '../src/api/meta.ts'
import { enqueue, runDue } from '../src/api/jobs.ts'
import { parseCount, parseReelsCsv, scoreReels, type Reel } from '../src/core/reels.ts'
import { NOW, setup } from './helpers.ts'

const reel = (competitorId: string, views: number | null, over: Partial<Reel> = {}) => ({ competitorId, views, likes: 5, comments: 5, postedOn: '2027-01-01', ...over }) as Reel
const CSV = 'Brand Name,Insta ID,Views,Likes,Comments,Upload Date,Caption,Transcript,Link\n'

describe('scoring', () => {
  it('compares a reel with its own brand, not with bigger ones', () => {
    const s = scoreReels([...[10, 10, 10, 10, 40].map((v) => reel('small', v)), ...[900, 1000, 1000, 1000, 1100].map((v) => reel('big', v))])
    expect(s.filter((r) => r.breakout).map((r) => r.views)).toEqual([40])
    expect(s.find((r) => r.views === 40)!.lift).toBe(4)
  })
  it('stays silent with too few reels, and keeps hidden counts apart from zero', () => {
    const [a] = scoreReels([reel('x', 500), reel('x', 10)])
    expect(a.lift).toBeNull()
    expect(scoreReels([reel('x', 100, { likes: null, comments: null })])[0].engagement).toBeNull()
  })
})

describe('reading an export', () => {
  it('reads short counts and timestamps', () => {
    expect(['7.0K', '1.2M', '12,400', '', '-'].map(parseCount)).toEqual([7000, 1200000, 12400, null, null])
    const [r] = parseReelsCsv(CSV + 'Acme,@Acme,383.9K,16K,88,2026-03-13T17:01:31.000Z,"Hi, there",Said this,https://example.com/reel/a/?x=1')
    expect(r).toMatchObject({ brand: 'Acme', handle: 'acme', views: 383900, postedOn: '2026-03-13', caption: 'Hi, there', externalId: 'https://example.com/reel/a' })
  })
  it('names the row that is wrong and drops links that are not web links', () => {
    expect(() => parseReelsCsv(CSV + 'Acme,a,lots,1,1,2026-03-13,c,,')).toThrow('Row 2: "lots"')
    expect(() => parseReelsCsv('Views\n1')).toThrow('Missing columns: Brand name, Upload date, Caption')
    expect(parseReelsCsv(CSV + 'Acme,a,1,1,1,2026-03-13,c,,javascript:alert(1)')[0].permalink).toBeNull()
  })
})

describe('reels API', () => {
  it('imports, updates counts without losing a transcript, and exports', async () => {
    const { client } = await setup()
    const a = client()
    await a('POST', '/auth/signup', { email: 'r@example.com', password: 'long enough password' })
    const link = 'https://example.com/reel/a'
    expect((await a('POST', '/reels/import', { csv: `${CSV}Acme,acme,100,1,1,2027-01-02,c,Watch how it works,${link}\nBolt,bolt,5,1,1,2027-01-03,d,,` })).json).toEqual({ added: 2, updated: 0, brands: 2 })
    expect((await a('POST', '/reels/import', { csv: `${CSV}ACME,acme,250,,2,2027-01-02,c,,${link}/` })).json).toMatchObject({ added: 0, updated: 1 })
    const { reels, competitors } = (await a('GET', '/reels')).json
    expect(competitors).toHaveLength(2)
    const got = reels.find((r: Reel) => r.competitor === 'Acme')
    expect(got).toMatchObject({ views: 250, likes: 1, comments: 2, transcript: 'Watch how it works', hook: 'demo' })
    await a('PATCH', `/reels/${got.id}`, { transcript: 'Steel vs plastic', saved: true })
    expect((await a('GET', '/reels')).json.reels.find((r: Reel) => r.id === got.id)).toMatchObject({ hook: 'comparison', saved: true })
    expect((await a('GET', '/reels.csv')).text.split('\r\n')).toHaveLength(3)
    const b = client()
    await b('POST', '/auth/demo', {})
    expect((await b('PATCH', `/reels/${got.id}`, { saved: false })).status).toBe(404)
    expect((await b('PATCH', `/competitors/${competitors[0].id}`, { pageId: null, handle: null })).status).toBe(404)
  })
  it('takes its own export back without storing anything twice', async () => {
    const { client } = await setup()
    const a = client()
    await a('POST', '/auth/demo', {})
    const { competitors, reels } = (await a('GET', '/reels')).json
    const typed = { permalink: null, postedOn: '2027-01-10', caption: '', transcript: '=Typed by hand', views: 900, likes: null, comments: null }
    expect((await a('POST', '/reels', { competitorId: competitors[0].id, reel: typed })).status).toBe(201)
    const again = await a('POST', '/reels/import', { csv: (await a('GET', '/reels.csv')).text })
    expect(again.json).toMatchObject({ added: 0, updated: reels.length + 1 })
  })
  it('syncs reels only, and one missing account does not stop the rest', async () => {
    const { client, db } = await setup()
    const a = client()
    await a('POST', '/auth/signup', { email: 's@example.com', password: 'long enough password' })
    for (const handle of ['gone', 'here']) await a('POST', '/competitors', { name: handle, pageId: null, handle, country: 'IE' })
    const media = [{ id: '1', permalink: 'https://example.com/reel/1/', timestamp: '2027-01-10T08:00:00+0000', media_product_type: 'REELS', view_count: 900, comments_count: 3, caption: 'x' }, { id: '2', timestamp: '2027-01-10T08:00:00+0000', media_product_type: 'FEED' }]
    const meta = new MetaClient({ token: 't', igUserId: '77', version: 'v26.0', base: 'https://graph.test', fetch: (async (u: URL) => u.searchParams.get('fields')!.includes('username(gone)')
      ? new Response(JSON.stringify({ error: { code: 110, message: 'Invalid user id' } }), { status: 400 })
      : new Response(JSON.stringify({ business_discovery: { media: { data: media } } }))) as typeof fetch })
    const ws = (await db.get<{ id: string }>('SELECT id FROM workspaces'))!.id
    await enqueue(db, ws, 'reels', NOW)
    await runDue(db, meta, () => NOW)
    expect((await a('GET', '/jobs')).json.jobs[0]).toMatchObject({ status: 'done', message: '1 new reels from 1 accounts. Not found as a business account: @gone.' })
    expect((await a('GET', '/reels')).json.reels).toMatchObject([{ views: 900, likes: null, comments: 3, postedOn: '2027-01-10' }])
  })
  it('gives the dashboard matching periods and each rival\'s trend', async () => {
    const { client } = await setup()
    const a = client()
    await a('POST', '/auth/demo', {})
    const t = (await a('GET', '/today?days=7')).json
    expect([t.daily.length, t.dailyBefore.length]).toEqual([7, 7])
    expect(t.daily.at(-1).date).toBe('2027-01-14')
    expect(t.dailyBefore.at(-1).date).toBe('2027-01-07')
    expect(t.now.spend).toBe(t.ads.reduce((s: number, x: { totals: { spend: number } }) => s + x.totals.spend, 0))
    expect(t.rivals).toHaveLength(5)
    expect(t.rivals[0].weeks.at(-1)).toBe(t.rivals[0].live)
    expect(t.reels[0].breakout).toBe(true)
  })
})
