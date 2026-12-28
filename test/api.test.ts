import { describe, expect, it } from 'vitest'
import { sweep, type Writer } from '../src/api/app.ts'
import { DEMO_BRAND } from '../src/demo/seed.ts'
import { setup } from './helpers.ts'

const account = { email: 'Asha@Example.com', password: 'long enough password' }

describe('accounts', () => {
  it('signs up, out and back in, ignoring email case', async () => {
    const { client } = await setup()
    const a = client()
    expect((await a('POST', '/auth/signup', account)).status).toBe(201)
    expect((await a('GET', '/me')).json.email).toBe('asha@example.com')
    await a('POST', '/auth/logout', {})
    expect((await a('GET', '/me')).status).toBe(401)
    expect((await a('POST', '/auth/login', { ...account, password: 'wrong password!' })).status).toBe(401)
    expect((await a('POST', '/auth/login', account)).status).toBe(200)
    expect((await a('POST', '/auth/signup', account)).status).toBe(409)
  })
  it('stores neither the password nor the session token', async () => {
    const { client, db } = await setup()
    const r = await client()('POST', '/auth/signup', account)
    const token = r.headers.get('set-cookie')!.match(/=([0-9a-f]+)/)![1]
    const dump = JSON.stringify([await db.all('SELECT * FROM users'), await db.all('SELECT * FROM sessions')])
    expect(dump).not.toContain(account.password)
    expect(dump).not.toContain(token)
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Lax/)
  })
  it('limits password guessing', async () => {
    const { client } = await setup()
    const a = client()
    let last = 0
    for (let i = 0; i < 21; i++) last = (await a('POST', '/auth/login', { email: 'bad' })).status
    expect(last).toBe(429)
  })
  it('refuses a cross-site form post', async () => {
    const { app } = await setup()
    expect((await app.request('/api/auth/login', { method: 'POST', body: '{}', headers: { 'content-type': 'text/plain' } })).status).toBe(415)
  })
})

describe('demo workspace', () => {
  it('fills every screen', async () => {
    const { client } = await setup()
    const a = client()
    await a('POST', '/auth/demo', {})
    const today = (await a('GET', '/today')).json
    expect(new Set(today.actions.map((x: { kind: string }) => x.kind))).toEqual(new Set(['scale', 'cut', 'refresh', 'test']))
    expect(today.changes.started.length).toBeGreaterThan(0)
    expect(today.changes.stopped.length).toBeGreaterThan(0)
    const research = (await a('GET', '/research')).json
    expect(research.gaps.length).toBeGreaterThan(2)
    const perf = (await a('GET', '/performance?days=30')).json
    expect(new Set(perf.ads.map((x: { verdict: string }) => x.verdict))).toEqual(new Set(['scale', 'keep', 'cut', 'learning']))
  })
  it('is removed once its session expires', async () => {
    const { client, db } = await setup()
    await client()('POST', '/auth/demo', {})
    await client()('POST', '/auth/signup', account)
    await sweep(db, new Date('2027-01-17T09:00:00Z'))
    expect(await db.all('SELECT * FROM workspaces')).toHaveLength(1)
    expect(await db.all('SELECT * FROM library_ads')).toHaveLength(0)
    expect(await db.all('SELECT * FROM metrics')).toHaveLength(0)
  })
})

describe('workspaces are separate', () => {
  it('hides and protects one workspace from another', async () => {
    const { client } = await setup()
    const a = client()
    const b = client()
    await a('POST', '/auth/demo', {})
    await b('POST', '/auth/demo', {})
    const lib = (await a('GET', '/library')).json
    const own = (await a('GET', '/performance')).json.ads[0]
    await a('POST', '/studio/generate', { hook: 'pain', angle: 'queue', audience: '', direction: '', count: 1 })
    const gen = (await a('GET', '/studio')).json.generations[0]
    const tries = await Promise.all([
      b('PATCH', `/library/${lib.ads[0].id}`, { saved: true }),
      b('DELETE', `/competitors/${lib.competitors[0].id}`),
      b('GET', `/performance/${own.id}`),
      b('PATCH', `/performance/${own.id}`, { hook: 'pain', angle: 'queue', format: 'image' }),
      b('GET', `/variants/${gen.variants[0].id}/creative.svg`),
      b('PATCH', `/variants/${gen.variants[0].id}`, { status: 'approved' }),
      b('DELETE', `/studio/${gen.id}`),
      b('GET', '/performance/not-an-id'),
      b('POST', '/library', { competitorId: lib.competitors[0].id, ad: { headline: 'x', body: 'x', format: 'image', startedOn: '2027-01-01', endedOn: null, variants: 1 } }),
    ])
    expect(tries.map((t) => t.status)).toEqual(Array(9).fill(404))
  })
})

describe('own data', () => {
  it('goes from an empty account to a verdict through the CSV import', async () => {
    const { client } = await setup()
    const a = client()
    await a('POST', '/auth/signup', account)
    expect((await a('GET', '/today')).json.actions).toEqual([])
    expect((await a('PUT', '/brand', { ...DEMO_BRAND, targetCpa: 0 })).status).toBe(400)
    expect((await a('PUT', '/brand', DEMO_BRAND)).status).toBe(200)
    const csv = 'Ad name,Day,Amount spent (INR),Impressions,Link clicks,Purchases\n' + Array.from({ length: 9 }, (_, i) => `Desk,2027-01-0${i + 1},3000,9000,120,9`).join('\n')
    expect((await a('POST', '/performance/import', { csv })).json).toEqual({ ads: 1, days: 9 })
    await a('POST', '/performance/import', { csv }) // importing twice must not double the spend
    const ad = (await a('GET', '/performance?days=30')).json.ads[0]
    expect(ad).toMatchObject({ verdict: 'scale', totals: { spend: 27000, purchases: 81 } })
    await a('PATCH', `/performance/${ad.id}`, { hook: 'founder', angle: 'home', format: 'ugc' })
    await a('POST', '/performance/import', { csv })
    expect((await a('GET', '/performance')).json.ads[0]).toMatchObject({ hook: 'founder', angle: 'home', format: 'ugc' })
  })
})

describe('without Claude', () => {
  it('still explains competitor ads and keeps the explanation', async () => {
    const { client } = await setup()
    const a = client()
    await a('POST', '/auth/demo', {})
    const ad = (await a('GET', '/library')).json.ads[0]
    const made = (await a('POST', `/library/${ad.id}/teardown`, {})).json.teardown
    expect(made.whyItWorks).toContain(`${ad.days} days`)
    expect((await a('GET', `/library/${ad.id}/teardown`)).json.teardown).toEqual(made)
  })
})

describe('changing the angles', () => {
  it('re-reads the library but leaves labels a person set', async () => {
    const { client } = await setup()
    const a = client()
    await a('POST', '/auth/demo', {})
    const own = (await a('GET', '/performance')).json.ads[0]
    await a('PATCH', `/performance/${own.id}`, { hook: 'founder', angle: 'home', format: 'ugc' })
    await a('PUT', '/brand', { ...DEMO_BRAND, angles: [{ id: 'home', name: 'Home', keywords: [], pain: 'x', payoff: 'y' }, { id: 'truck', name: 'Trucks', keywords: ['truck'], pain: 'x', payoff: 'y' }] })
    const ads = (await a('GET', '/library')).json.ads
    expect(ads.filter((x: { angle: string }) => x.angle === 'truck')).toHaveLength(2)
    expect((await a('GET', '/performance')).json.ads[0]).toMatchObject({ hook: 'founder', angle: 'home' })
  })
})

describe('studio', () => {
  const brief = { hook: 'pain', angle: 'queue', audience: 'Office workers', direction: '', count: 2 }
  const draft = { headline: 'Hot at your desk', body: 'Plug in and eat.', cta: 'Shop now', template: 'hero', points: ['Heats in 30 minutes'], rationale: 'r' }
  const fake = (variants: object[], prompts: string[] = []): Writer => ({ label: 'Claude', json: async (p, schema) => { prompts.push(p.user); return schema.parse({ variants }) } })

  it('gives Claude the evidence and keeps no more than asked', async () => {
    const prompts: string[] = []
    const { client } = await setup({ writer: () => fake([draft, draft, draft], prompts) })
    const a = client()
    await a('POST', '/auth/demo', {})
    await a('POST', '/studio/generate', brief)
    const g = (await a('GET', '/studio')).json.generations[0]
    expect(g.engine).toBe('Claude')
    expect(g.variants).toHaveLength(2)
    const sent = JSON.parse(prompts[0])
    expect(sent.competitor_ads_still_running[0].headline).toBe('Skip the queue')
    expect(sent.our_past_ads.length).toBeGreaterThan(0)
  })
  it('will not approve an invented claim, and drops approval when an edit adds one', async () => {
    const { client } = await setup({ writer: () => fake([{ ...draft, body: 'Trusted by 50,000 offices.' }, draft]) })
    const a = client()
    await a('POST', '/auth/demo', {})
    await a('POST', '/studio/generate', brief)
    const [bad, good] = (await a('GET', '/studio')).json.generations[0].variants
    expect((await a('PATCH', `/variants/${bad.id}`, { status: 'approved' })).status).toBe(409)
    expect((await a('PATCH', `/variants/${good.id}`, { status: 'approved' })).json.variant.status).toBe('approved')
    expect((await a('GET', '/studio/launch-sheet.csv')).text.split('\r\n')).toHaveLength(2)
    expect((await a('PATCH', `/variants/${good.id}`, { headline: 'Loved by 900 teams' })).json.variant.status).toBe('draft')
    const svg = await a('GET', `/variants/${good.id}/creative.svg?ratio=9:16`)
    expect(svg.headers.get('content-type')).toBe('image/svg+xml')
    expect(svg.text).toContain('viewBox="0 0 1080 1920"')
  })
})

describe('public demo', () => {
  it('gives each visitor a workspace of their own and has no accounts', async () => {
    const { client, db } = await setup({ demoOnly: true, allowSignup: false })
    const a = client(), b = client()
    expect((await a('GET', '/health')).json.demo_only).toBe(true)
    for (const path of ['/auth/signup', '/auth/login']) expect((await a('POST', path, account)).status).toBe(403)
    for (const visitor of [a, b]) expect((await visitor('POST', '/auth/demo', {})).status).toBeLessThan(300)
    expect(await db.all('SELECT id FROM users')).toHaveLength(2)
  })
})
