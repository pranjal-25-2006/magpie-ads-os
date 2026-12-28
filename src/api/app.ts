import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { z } from 'zod'
import { breakdown, fatigue, gapMap, nextActions, recentChanges, reportAds, rivalTrend, scoreLibrary, topGaps, total } from '../core/analysis.ts'
import { composeFromTemplates, explain, teardownPrompt, teardownSchema, variantsPrompt, variantsSchema, type Prompt, type Teardown } from '../core/compose.ts'
import { renderCreative, RATIOS, type Ratio } from '../core/creative.ts'
import { ImportError, parseCsv, parsePerformanceCsv, toCsv } from '../core/csv.ts'
import { addDays, isDay, isoDay } from '../core/dates.ts'
import { cleanHandle, parseReelsCsv, reelKey, scoreReels } from '../core/reels.ts'
import { checkCopy } from '../core/policy.ts'
import { CTAS, FORMATS, HOOKS, HOOK_LABEL, TEMPLATES, type Brand, type VariantDraft } from '../core/types.ts'
import { seedDemo } from '../demo/seed.ts'
import { hashPassword, hashToken, newToken, RateLimit, verifyPassword } from './auth.ts'
import type { Db } from './db.ts'
import { enqueue, JOB_KINDS, type Job } from './jobs.ts'
import * as store from './store.ts'

/** Anything that can answer a prompt with JSON matching a schema: Claude on the server, or the viewer's Claude in the preview. */
export interface Writer { label: string; json<T>(prompt: Prompt, schema: z.ZodType<T>): Promise<T> }
export class WriterError extends Error {}

export interface Deps {
  db: Db
  writer: () => Writer | null
  connections: { metaLibrary: boolean; metaAds: boolean; instagram?: boolean }
  now?: () => Date
  secureCookies?: boolean
  clientIp?: (c: Context) => string
  /** Signs every request in as this user. Only for the in-browser preview, which has no cookies. */
  fixedUser?: string
  allowSignup?: boolean
  /** A public demo: the only way in is a private copy of the demo workspace. There are no accounts. */
  demoOnly?: boolean
  onJob?: () => void
}

type Env = { Variables: { ws: store.Workspace; userId: string } }

const COOKIE = 'magpie_session'
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const palette = z.object({ ground: color, ink: color, accent: color })
const short = (n: number) => z.string().trim().max(n)
const list = (n: number, len = 120) => z.array(short(len).min(1)).max(n)

const brandSchema = z.object({
  name: short(60).min(1), product: short(300), price: z.number().min(0).max(1e9), currency: z.string().regex(/^[A-Z]{3}$/),
  targetCpa: z.number().positive('Set a target cost per purchase above zero.').max(1e9), offer: short(120), audiences: list(10), proofPoints: list(12), bannedWords: list(40), voice: short(300),
  angles: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/), name: short(40).min(1), keywords: list(30, 40), pain: short(80).min(1), payoff: short(80).min(1) })).min(1).max(8)
    .refine((a) => new Set(a.map((x) => x.id)).size === a.length, 'Two angles share the same id.'),
  palette,
  productImage: z.string().max(1_500_000).regex(/^(data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+)?$/, 'Use a PNG, JPEG or WebP image.'),
})
const credentials = z.object({ email: z.email().max(200).transform((s) => s.toLowerCase()), password: z.string().min(10, 'Use at least 10 characters.').max(200) })

async function read<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  if (!c.req.header('content-type')?.startsWith('application/json')) throw new HTTPException(415, { message: 'Send JSON.' })
  const parsed = schema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    throw new HTTPException(400, { message: `${i.path.length ? i.path.join('.') + ': ' : ''}${i.message}` })
  }
  return parsed.data
}
const notFound = (what: string) => new HTTPException(404, { message: `${what} not found.` })

export function createApp(deps: Deps) {
  const { db } = deps
  const now = deps.now ?? (() => new Date())
  const today = () => isoDay(now())
  const ip = deps.clientIp ?? (() => 'local')
  const loginLimit = new RateLimit(20, 15 * 60_000)
  const demoLimit = new RateLimit(10, 60 * 60_000)
  const aiLimit = new RateLimit(40, 60 * 60_000)

  const app = new Hono<Env>().basePath('/api')
  app.use(secureHeaders())
  app.use(bodyLimit({ maxSize: 12 * 1024 * 1024, onError: () => { throw new HTTPException(413, { message: 'That file is over 12 MB.' }) } }))
  app.onError((e, c) => {
    if (e instanceof HTTPException) return c.json({ error: e.message || 'Request failed.' }, e.status)
    if (e instanceof ImportError) return c.json({ error: e.message }, 400)
    // A malformed id in the address can match nothing.
    if ((e as { code?: string }).code === '22P02') return c.json({ error: 'Not found.' }, 404)
    if (e instanceof WriterError) return c.json({ error: e.message }, 502)
    console.error(e)
    return c.json({ error: 'Something went wrong on the server.' }, 500)
  })
  app.notFound((c) => c.json({ error: 'No such endpoint.' }, 404))

  // ---------- Sessions ----------

  async function startSession(c: Context, userId: string, days: number) {
    const token = newToken()
    await db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', await hashToken(token), userId, new Date(now().getTime() + days * 86_400_000).toISOString())
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/', secure: deps.secureCookies ?? false, maxAge: days * 86_400 })
  }
  async function createUser(email: string, password: string, brand: Brand, demo: boolean) {
    const userId = store.uid()
    const ws = store.uid()
    await db.tx(async (q) => {
      if (!await q.run('INSERT INTO users (id, email, password, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING', userId, email, password, now().toISOString()))
        throw new HTTPException(409, { message: 'That email already has an account. Sign in instead.' })
      await q.run('INSERT INTO workspaces (id, user_id, brand, demo) VALUES ($1, $2, $3::jsonb, $4)', ws, userId, JSON.stringify(brand), demo)
    })
    return { userId, ws }
  }

  app.get('/health', async (c) => { await db.get('SELECT 1'); return c.json({ ok: true, demo_only: !!deps.demoOnly }) })

  if (deps.demoOnly) app.on('POST', ['/auth/signup', '/auth/login'], () => { throw new HTTPException(403, { message: 'This public demo has no accounts. Open the demo workspace instead.' }) })
  app.post('/auth/signup', async (c) => {
    if (deps.allowSignup === false) throw new HTTPException(403, { message: 'Sign-up is closed on this server.' })
    if (!loginLimit.allow(ip(c))) throw new HTTPException(429, { message: 'Too many attempts. Try again in 15 minutes.' })
    const { email, password } = await read(c, credentials)
    const { userId } = await createUser(email, await hashPassword(password), store.EMPTY_BRAND, false)
    await startSession(c, userId, 30)
    return c.json({ ok: true }, 201)
  })

  // Verified against when the email is unknown, so both failures take the same time.
  let decoy: Promise<string> | undefined
  app.post('/auth/login', async (c) => {
    if (!loginLimit.allow(ip(c))) throw new HTTPException(429, { message: 'Too many attempts. Try again in 15 minutes.' })
    const { email, password } = await read(c, credentials.extend({ password: z.string().max(200) }))
    const user = await db.get<{ id: string; password: string }>('SELECT id, password FROM users WHERE email = $1', email)
    const ok = await verifyPassword(password, user?.password ?? await (decoy ??= hashPassword(newToken())))
    if (!user || !ok) throw new HTTPException(401, { message: 'That email and password do not match.' })
    await startSession(c, user.id, 30)
    return c.json({ ok: true })
  })

  /** Every visitor gets a private copy of the demo, removed by the server a day later. */
  app.post('/auth/demo', async (c) => {
    if (!demoLimit.allow(ip(c))) throw new HTTPException(429, { message: 'Too many demo workspaces from this address. Try again in an hour.' })
    const { userId, ws } = await createUser(`demo-${store.uid()}@demo.invalid`, '!', store.EMPTY_BRAND, true)
    await seedDemo(db, ws, today())
    await startSession(c, userId, 1)
    return c.json({ ok: true }, 201)
  })

  app.post('/auth/logout', async (c) => {
    const token = getCookie(c, COOKIE)
    if (token) await db.run('DELETE FROM sessions WHERE token_hash = $1', await hashToken(token))
    deleteCookie(c, COOKIE, { path: '/' })
    return c.json({ ok: true })
  })

  app.use(async (c, next) => {
    let userId = deps.fixedUser
    const token = getCookie(c, COOKIE)
    if (!userId && token)
      userId = (await db.get<{ user_id: string }>('SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > $2', await hashToken(token), now().toISOString()))?.user_id
    const ws = userId && await store.workspaceOf(db, userId)
    if (!userId || !ws) throw new HTTPException(401, { message: 'Sign in first.' })
    c.set('userId', userId)
    c.set('ws', ws)
    await next()
  })

  // ---------- Shared reads ----------

  const library = async (ws: store.Workspace) => scoreLibrary(await store.libraryAds(db, ws.id), today())
  const results = async (ws: store.Workspace) => {
    const [ads, metrics] = await Promise.all([store.ownAds(db, ws.id), store.metricsByAd(db, ws.id)])
    return { metrics, over: (days: number) => reportAds(ads, metrics, ws.brand, addDays(today(), -days - 1), addDays(today(), -1)) }
  }
  const windowDays = (c: Context, fallback: '14' | '30') => z.enum(['7', '14', '30', '60']).catch(fallback).transform(Number).parse(c.req.query('days'))
  const useWriter = (ws: store.Workspace) => {
    const w = deps.writer()
    if (w && !aiLimit.allow(ws.id)) throw new HTTPException(429, { message: 'You have used this hour\'s Claude requests. Try again later.' })
    return w
  }

  app.get('/me', async (c) => {
    const { brand, demo } = c.get('ws')
    const user = await db.get<{ email: string }>('SELECT email FROM users WHERE id = $1', c.get('userId'))
    return c.json({ email: demo ? 'Demo workspace' : user!.email, demo, brand, writer: deps.writer()?.label ?? null, connections: deps.connections, today: today() })
  })

  app.put('/brand', async (c) => {
    const ws = c.get('ws')
    const brand = await read(c, brandSchema)
    await db.run('UPDATE workspaces SET brand = $1::jsonb WHERE id = $2', JSON.stringify(brand), ws.id)
    if (JSON.stringify(brand.angles) !== JSON.stringify(ws.brand.angles)) await store.reclassify(db, ws.id, brand)
    return c.json({ brand })
  })

  // ---------- Today ----------

  app.get('/today', async (c) => {
    const ws = c.get('ws')
    const t = today()
    const days = windowDays(c, '14')
    const [lib, own, posts, rivals, dismissed] = await Promise.all([library(ws), results(ws), store.reels(db, ws.id), store.competitors(db, ws.id), db.all<{ key: string }>('SELECT key FROM dismissals WHERE ws = $1 AND until > $2', ws.id, t)])
    const ads = own.over(days)
    const cells = gapMap(lib, own.over(60), ws.brand.angles, ws.brand.targetCpa)
    const hidden = new Set(dismissed.map((d) => d.key))
    const byDay = Map.groupBy([...own.metrics.values()].flat(), (d) => d.date)
    // Every day gets a row, so a gap in delivery shows as a gap and the two periods line up.
    const period = (back: number) => Array.from({ length: days }, (_, i) => addDays(t, -back - days + i))
    const pool = (dates: string[]) => total(dates.flatMap((d) => byDay.get(d) ?? []))
    const daily = (dates: string[]) => dates.map((date) => { const x = pool([date]); return { date, spend: x.spend, purchases: x.purchases, cpa: x.cpa.value, roas: x.roas, ctr: x.ctr } })
    return c.json({
      days, ads, actions: nextActions(ads, cells, ws.brand, days).filter((a) => !hidden.has(a.key)),
      now: pool(period(0)), previous: pool(period(days)), daily: daily(period(0)), dailyBefore: daily(period(days)),
      changes: recentChanges(lib, t), rivals: rivalTrend(lib, rivals, t),
      reels: scoreReels(posts).filter((r) => (r.lift ?? 0) > 1 && r.postedOn > addDays(t, -60)).sort((x, y) => y.lift! - x.lift!).slice(0, 4),
    })
  })

  app.post('/actions/dismiss', async (c) => {
    const { key } = await read(c, z.object({ key: short(200).min(1) }))
    await db.run('INSERT INTO dismissals (ws, key, until) VALUES ($1, $2, $3) ON CONFLICT (ws, key) DO UPDATE SET until = excluded.until', c.get('ws').id, key, addDays(today(), 7))
    return c.json({ ok: true })
  })
  app.post('/actions/restore', async (c) => {
    const { key } = await read(c, z.object({ key: short(200).min(1) }))
    await db.run('DELETE FROM dismissals WHERE ws = $1 AND key = $2', c.get('ws').id, key)
    return c.json({ ok: true })
  })

  // ---------- Competitors ----------

  app.get('/library', async (c) => {
    const ws = c.get('ws')
    const [competitors, ads] = await Promise.all([store.competitors(db, ws.id), library(ws)])
    return c.json({ competitors, ads })
  })

  const handle = z.string().transform(cleanHandle).pipe(z.string().regex(/^[a-z0-9._]{1,30}$/, 'That is not an Instagram handle.')).nullable()
  const pageId = z.string().regex(/^\d{5,25}$/, 'A page ID is digits only.').nullable()
  const competitorInput = z.object({
    name: short(60).min(1), pageId,
    handle: handle.default(null), country: z.string().regex(/^[A-Z]{2}$/), palette: palette.optional(),
  })
  const COLOURS = [['#2f6fd0', '#10213f', '#ffd54a'], ['#e9785a', '#3b1712', '#fff1d6'], ['#3a8f6b', '#0f2c20', '#ffe27a'], ['#cfd5da', '#22282d', '#e24b4b'], ['#7a5bb5', '#22143d', '#ffc857']]
  const addCompetitor = async (ws: store.Workspace, input: { name: string; pageId: string | null; handle: string | null; country: string; palette?: Brand['palette'] }) => {
    const count = (await store.competitors(db, ws.id)).length
    if (count >= 25) throw new HTTPException(400, { message: 'You can track up to 25 competitors.' })
    const [ground, ink, accent] = COLOURS[count % COLOURS.length]
    const id = store.uid()
    await db.run('INSERT INTO competitors (id, ws, name, page_id, handle, country, palette) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)', id, ws.id, input.name, input.pageId, input.handle, input.country, JSON.stringify(input.palette ?? { ground, ink, accent }))
    return id
  }
  app.post('/competitors', async (c) => c.json({ id: await addCompetitor(c.get('ws'), await read(c, competitorInput)) }, 201))
  app.patch('/competitors/:id', async (c) => {
    const p = await read(c, z.object({ pageId, handle }))
    if (!await db.run('UPDATE competitors SET page_id = $1, handle = $2 WHERE id = $3 AND ws = $4', p.pageId, p.handle, c.req.param('id'), c.get('ws').id)) throw notFound('Competitor')
    return c.json({ ok: true })
  })
  app.delete('/competitors/:id', async (c) => {
    if (!await db.run('DELETE FROM competitors WHERE id = $1 AND ws = $2', c.req.param('id'), c.get('ws').id)) throw notFound('Competitor')
    return c.json({ ok: true })
  })

  const adInput = z.object({
    headline: short(300), body: short(5000), cta: short(40).optional(), format: z.enum(FORMATS),
    startedOn: z.string().refine(isDay, 'Use a YYYY-MM-DD date.'), endedOn: z.string().refine(isDay, 'Use a YYYY-MM-DD date.').nullable(),
    variants: z.number().int().min(1).max(500),
  }).refine((a) => a.headline || a.body, 'Paste the ad text or its headline.')
    .refine((a) => !a.endedOn || a.endedOn >= a.startedOn, 'The end date is before the start date.')
  app.post('/library', async (c) => {
    const ws = c.get('ws')
    const { competitorId, ad } = await read(c, z.object({ competitorId: z.string(), ad: adInput }))
    if (!(await store.competitors(db, ws.id)).some((x) => x.id === competitorId)) throw notFound('Competitor')
    if (ad.startedOn > today()) throw new HTTPException(400, { message: 'The start date is in the future.' })
    await store.upsertLibrary(db, ws.id, ws.brand, competitorId, [{ ...ad, externalId: `manual:${store.uid()}`, snapshotUrl: null }])
    return c.json({ ok: true }, 201)
  })

  app.patch('/library/:id', async (c) => {
    const patch = await read(c, z.object({ saved: z.boolean().optional(), note: short(1000).optional() }))
    const n = await db.run('UPDATE library_ads SET saved = coalesce($1::boolean, saved), note = coalesce($2::text, note) WHERE id = $3 AND ws = $4',
      patch.saved ?? null, patch.note ?? null, c.req.param('id'), c.get('ws').id)
    if (!n) throw notFound('Ad')
    return c.json({ ok: true })
  })

  app.get('/library/:id/teardown', async (c) => {
    const row = await db.get<{ teardown: Teardown | null }>('SELECT teardown FROM library_ads WHERE id = $1 AND ws = $2', c.req.param('id'), c.get('ws').id)
    if (!row) throw notFound('Ad')
    return c.json({ teardown: row.teardown })
  })
  app.post('/library/:id/teardown', async (c) => {
    const ws = c.get('ws')
    const ad = (await library(ws)).find((a) => a.id === c.req.param('id'))
    if (!ad) throw notFound('Ad')
    const writer = useWriter(ws)
    const teardown = writer ? await writer.json(teardownPrompt(ws.brand, ad), teardownSchema) : explain(ws.brand, ad)
    await db.run('UPDATE library_ads SET teardown = $1::jsonb WHERE id = $2', JSON.stringify(teardown), ad.id)
    return c.json({ teardown })
  })

  // ---------- Research ----------

  app.get('/research', async (c) => {
    const ws = c.get('ws')
    const [lib, own] = await Promise.all([library(ws), results(ws)])
    const cells = gapMap(lib, own.over(60), ws.brand.angles, ws.brand.targetCpa)
    return c.json({ cells, gaps: topGaps(cells), proven: lib.filter((a) => a.proven), saved: lib.filter((a) => a.saved) })
  })

  // ---------- Reels ----------

  app.get('/reels', async (c) => {
    const ws = c.get('ws')
    const [competitors, reels] = await Promise.all([store.competitors(db, ws.id), store.reels(db, ws.id)])
    return c.json({ competitors, reels: scoreReels(reels) })
  })

  const views = z.number().int().min(0).max(2e9).nullable()
  app.post('/reels', async (c) => {
    const ws = c.get('ws')
    const { competitorId, reel } = await read(c, z.object({ competitorId: z.string(), reel: z.object({
      permalink: z.string().trim().max(500).regex(/^https?:\/\//i, 'Paste the full link, starting with https.').nullable(), postedOn: z.string().refine(isDay, 'Use a YYYY-MM-DD date.'),
      caption: short(5000), transcript: short(20_000), views, likes: views, comments: views,
    }).refine((r) => r.caption || r.transcript, 'Add the caption or what is said.') }))
    if (!(await store.competitors(db, ws.id)).some((x) => x.id === competitorId)) throw notFound('Competitor')
    if (reel.postedOn > today()) throw new HTTPException(400, { message: 'The date is in the future.' })
    await store.upsertReels(db, ws.id, ws.brand, competitorId, [{ ...reel, externalId: reelKey(reel) }])
    return c.json({ ok: true }, 201)
  })
  app.patch('/reels/:id', async (c) => {
    const ws = c.get('ws')
    const p = await read(c, z.object({ saved: z.boolean().optional(), note: short(1000).optional(), transcript: short(20_000).optional() }))
    if (!await db.run('UPDATE reels SET saved = coalesce($1::boolean, saved), note = coalesce($2::text, note) WHERE id = $3 AND ws = $4', p.saved ?? null, p.note ?? null, c.req.param('id'), ws.id)) throw notFound('Reel')
    if (p.transcript !== undefined) await store.setTranscript(db, ws.id, ws.brand, c.req.param('id'), p.transcript)
    return c.json({ ok: true })
  })
  app.post('/reels/import', async (c) => {
    const ws = c.get('ws')
    const rows = parseReelsCsv((await read(c, z.object({ csv: z.string().min(1) }))).csv)
    if (!rows.length) throw new ImportError('The file has a header but no rows.')
    const known = await store.competitors(db, ws.id)
    const groups = Map.groupBy(rows, (r) => {
      const hit = known.find((k) => (r.handle && k.handle === r.handle) || k.name.toLowerCase() === r.brand.toLowerCase())
      return hit?.id ?? `new:${r.brand.toLowerCase()}`
    })
    const fresh = [...groups.keys()].filter((k) => k.startsWith('new:')).length
    if (known.length + fresh > 25) throw new HTTPException(400, { message: 'This file would take you past 25 competitors.' })
    let added = 0
    for (const [key, list] of groups) {
      const parsed = handle.safeParse(list.find((r) => r.handle)?.handle ?? null)
      const id = key.startsWith('new:') ? await addCompetitor(ws, { name: list[0].brand, pageId: null, handle: parsed.success ? parsed.data : null, country: 'IE' }) : key
      added += (await store.upsertReels(db, ws.id, ws.brand, id, list)).added
    }
    return c.json({ added, updated: rows.length - added, brands: groups.size })
  })
  app.get('/reels.csv', async (c) => {
    const ws = c.get('ws')
    const angle = (id: string) => ws.brand.angles.find((a) => a.id === id)?.name ?? id
    c.header('Content-Type', 'text/csv; charset=utf-8')
    c.header('Content-Disposition', 'attachment; filename="reels.csv"')
    return c.body(toCsv([
      ['Brand name', 'Handle', 'Upload date', 'Views', 'Likes', 'Comments', 'Engagement rate', 'Times usual views', 'Hook', 'Angle', 'Caption', 'Transcript', 'Link'],
      ...scoreReels(await store.reels(db, ws.id)).map((r) => [r.competitor, r.handle ?? '', r.postedOn, r.views ?? '', r.likes ?? '', r.comments ?? '', r.engagement?.toFixed(4) ?? '', r.lift?.toFixed(1) ?? '', HOOK_LABEL[r.hook], angle(r.angle), r.caption, r.transcript, r.permalink ?? '']),
    ]))
  })

  // ---------- Performance ----------

  app.get('/performance', async (c) => {
    const ws = c.get('ws')
    const days = windowDays(c, '30')
    const ads = (await results(ws)).over(days)
    const target = ws.brand.targetCpa
    return c.json({
      days, ads, total: total(ads.map((a) => ({ ...a.totals, date: '' }))),
      breakdown: { hook: breakdown(ads, 'hook', target), angle: breakdown(ads, 'angle', target), format: breakdown(ads, 'format', target) },
    })
  })
  app.get('/performance/:id', async (c) => {
    const ws = c.get('ws')
    const ad = (await store.ownAds(db, ws.id)).find((a) => a.id === c.req.param('id'))
    if (!ad) throw notFound('Ad')
    const daily = (await store.metricsByAd(db, ws.id)).get(ad.id) ?? []
    return c.json({ ad, daily, fatigue: fatigue(daily) })
  })
  app.patch('/performance/:id', async (c) => {
    const ws = c.get('ws')
    const p = await read(c, z.object({ hook: z.enum(HOOKS), angle: z.string(), format: z.enum(FORMATS) }))
    if (!ws.brand.angles.some((a) => a.id === p.angle)) throw notFound('Angle')
    if (!await db.run('UPDATE own_ads SET hook = $1, angle = $2, format = $3, dna_locked = true WHERE id = $4 AND ws = $5', p.hook, p.angle, p.format, c.req.param('id'), ws.id)) throw notFound('Ad')
    return c.json({ ok: true })
  })
  app.post('/performance/import', async (c) => {
    const ws = c.get('ws')
    const { csv } = await read(c, z.object({ csv: z.string().min(1) }))
    const rows = parsePerformanceCsv(csv)
    if (!rows.length) throw new ImportError(parseCsv(csv).length > 1 ? 'No row has an ad name.' : 'The file has a header but no rows.')
    return c.json(await store.upsertPerformance(db, ws.id, ws.brand, rows))
  })

  // ---------- Studio ----------

  interface VariantRow { id: string; generation_id: string; headline: string; body: string; cta: string; template: string; points: string[]; rationale: string; status: string }
  const variantOut = (v: VariantRow, brand: Brand) => {
    const draft = { headline: v.headline, body: v.body, cta: v.cta, template: v.template, points: v.points, rationale: v.rationale } as VariantDraft
    return { id: v.id, status: v.status, ...draft, checks: checkCopy(draft, brand) }
  }
  const myVariant = async (c: Context<Env>, id: string) => {
    const v = await db.get<VariantRow>('SELECT v.* FROM variants v JOIN generations g ON g.id = v.generation_id WHERE v.id = $1 AND g.ws = $2', id, c.get('ws').id)
    if (!v) throw notFound('Variant')
    return v
  }
  interface GenRow { id: string; hook: string; angle: string; audience: string; engine: string; evidence: object; created_at: Date }

  app.get('/studio', async (c) => {
    const ws = c.get('ws')
    const gens = await db.all<GenRow>('SELECT id, hook, angle, audience, engine, evidence, created_at FROM generations WHERE ws = $1 ORDER BY created_at DESC LIMIT 20', ws.id)
    const variants = Map.groupBy(await db.all<VariantRow>('SELECT * FROM variants WHERE generation_id = ANY($1::uuid[]) ORDER BY position', gens.map((g) => g.id)), (v) => v.generation_id)
    return c.json({
      generations: gens.map((g) => ({ ...g, variants: (variants.get(g.id) ?? []).map((v) => variantOut(v, ws.brand)) })),
    })
  })

  app.post('/studio/generate', async (c) => {
    const ws = c.get('ws')
    const input = await read(c, z.object({ hook: z.enum(HOOKS), angle: z.string(), audience: short(120), direction: short(500), count: z.number().int().min(1).max(6) }))
    const angle = ws.brand.angles.find((a) => a.id === input.angle)
    if (!angle) throw notFound('Angle')
    if (!ws.brand.name) throw new HTTPException(400, { message: 'Fill in your brand in Settings first.' })
    const brief = { ...input, angle }

    const near = <T extends { hook: string; angle: string }>(xs: T[]) =>
      xs.map((x) => ({ x, fit: Number(x.hook === input.hook) + Number(x.angle === input.angle) })).filter((y) => y.fit).sort((a, b) => b.fit - a.fit).map((y) => y.x)
    const [lib, own] = await Promise.all([library(ws), results(ws)])
    const theirs = near(lib.filter((a) => a.proven)).slice(0, 5)
    const ours = near(own.over(60)).slice(0, 5)
    const evidence = {
      competitor: theirs.map((a) => ({ id: a.id, brand: a.competitor, headline: a.headline, body: a.body, days_running: a.days, versions: a.variants })),
      own: ours.map((a) => ({ id: a.id, name: a.name, headline: a.headline, verdict: a.verdict, cost_per_purchase: a.totals.cpa.value && Math.round(a.totals.cpa.value), tired: !!a.fatigue })),
    }

    const writer = useWriter(ws)
    const drafts: VariantDraft[] = writer
      ? (await writer.json(variantsPrompt(ws.brand, brief, evidence), variantsSchema)).variants.slice(0, input.count)
      : composeFromTemplates(ws.brand, brief)
    if (!drafts.length) throw new WriterError('Claude returned no variants. Try again.')

    const id = store.uid()
    await db.tx(async (q) => {
      await q.run('INSERT INTO generations (id, ws, hook, angle, audience, engine, evidence, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)', id, ws.id, input.hook, input.angle, input.audience, writer?.label ?? 'Template writer',
        JSON.stringify({ competitor: theirs.map((a) => ({ id: a.id, label: `${a.competitor}: ${a.headline}`, days: a.days })), own: evidence.own.map(({ id, name, verdict }) => ({ id, label: name, verdict })) }), now().toISOString())
      await q.run(`INSERT INTO variants (id, generation_id, position, headline, body, cta, template, points, rationale)
        SELECT x.id, $1, x.position, x.headline, x.body, x.cta, x.template, x.points, x.rationale
        FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, position integer, headline text, body text, cta text, template text, points jsonb, rationale text)`,
        id, JSON.stringify(drafts.map((d, position) => ({ ...d, id: store.uid(), position, points: d.points.slice(0, 3) }))))
    })
    return c.json({ id }, 201)
  })

  app.patch('/variants/:id', async (c) => {
    const ws = c.get('ws')
    const patch = await read(c, z.object({
      headline: short(200).min(1), body: short(2000), cta: z.enum(CTAS), template: z.enum(TEMPLATES), points: list(3, 80), status: z.enum(['draft', 'approved', 'rejected']),
    }).partial())
    const v = await myVariant(c, c.req.param('id'))
    const next: VariantRow = { ...v, ...patch }
    const out = variantOut(next, ws.brand)
    const blocked = out.checks.find((x) => x.level === 'block')
    if (blocked) {
      if (patch.status === 'approved') throw new HTTPException(409, { message: blocked.message })
      // An edit that breaks a rule cannot stay approved.
      if (next.status === 'approved') next.status = out.status = 'draft'
    }
    await db.run('UPDATE variants SET headline = $1, body = $2, cta = $3, template = $4, points = $5::jsonb, status = $6 WHERE id = $7', next.headline, next.body, next.cta, next.template, JSON.stringify(next.points), next.status, v.id)
    return c.json({ variant: out })
  })

  app.delete('/studio/:id', async (c) => {
    if (!await db.run('DELETE FROM generations WHERE id = $1 AND ws = $2', c.req.param('id'), c.get('ws').id)) throw notFound('Set')
    return c.json({ ok: true })
  })

  app.get('/variants/:id/creative.svg', async (c) => {
    const { brand, demo } = c.get('ws')
    const v = variantOut(await myVariant(c, c.req.param('id')), brand)
    const ratio = c.req.query('ratio') ?? '1:1'
    if (!(ratio in RATIOS)) throw new HTTPException(400, { message: 'ratio must be 1:1, 4:5 or 9:16.' })
    c.header('Content-Type', 'image/svg+xml')
    c.header('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'")
    return c.body(renderCreative({ ...v, brand: brand.name, palette: brand.palette, productImage: brand.productImage, art: demo ? 'tiffin' : 'box' }, ratio as Ratio, v.id))
  })

  app.get('/studio/launch-sheet.csv', async (c) => {
    const ws = c.get('ws')
    const rows = await db.all<VariantRow & { hook: keyof typeof HOOK_LABEL; angle: string }>(
      "SELECT v.*, g.hook, g.angle FROM variants v JOIN generations g ON g.id = v.generation_id WHERE g.ws = $1 AND v.status = 'approved' ORDER BY g.created_at DESC, v.position", ws.id)
    const angle = (id: string) => ws.brand.angles.find((a) => a.id === id)?.name ?? id
    c.header('Content-Type', 'text/csv; charset=utf-8')
    c.header('Content-Disposition', 'attachment; filename="launch-sheet.csv"')
    return c.body(toCsv([
      ['Ad name', 'Primary text', 'Headline', 'Call to action', 'Hook', 'Angle', 'Layout'],
      ...rows.map((v, i) => [`${HOOK_LABEL[v.hook]} / ${angle(v.angle)} / ${String(i + 1).padStart(2, '0')}`, v.body, v.headline, v.cta, HOOK_LABEL[v.hook], angle(v.angle), v.template]),
    ]))
  })

  // ---------- Syncs ----------

  app.get('/jobs', async (c) => c.json({
    jobs: await db.all<Job>('SELECT id, kind, status, attempts, message, created_at, finished_at FROM jobs WHERE ws = $1 ORDER BY created_at DESC LIMIT 15', c.get('ws').id),
  }))
  app.post('/jobs', async (c) => {
    const { kind } = await read(c, z.object({ kind: z.enum(JOB_KINDS) }))
    const ws = c.get('ws')
    if (ws.demo) throw new HTTPException(400, { message: 'The demo workspace uses sample data, so it does not sync.' })
    const id = await enqueue(db, ws.id, kind, now())
    deps.onJob?.()
    return c.json({ id }, 202)
  })

  return app
}

/** Clears expired sessions and demo workspaces nobody can sign in to any more. */
export async function sweep(db: Db, now: Date): Promise<void> {
  await db.run('DELETE FROM sessions WHERE expires_at <= $1', now.toISOString())
  // An hour's grace, so a demo still being created is not taken for an abandoned one.
  await db.run('DELETE FROM users u USING workspaces w WHERE w.user_id = u.id AND w.demo AND u.created_at < $1 AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)', new Date(now.getTime() - 3_600_000).toISOString())
}
