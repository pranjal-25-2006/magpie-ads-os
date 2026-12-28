import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { z } from 'zod'
import { breakdown, fatigue, gapMap, nextActions, recentChanges, reportAds, scoreLibrary, topGaps, total } from '../core/analysis.ts'
import { composeFromTemplates, teardownPrompt, teardownSchema, variantsPrompt, variantsSchema, type Prompt } from '../core/compose.ts'
import { renderCreative, RATIOS, type Ratio } from '../core/creative.ts'
import { ImportError, parseCsv, parsePerformanceCsv, toCsv } from '../core/csv.ts'
import { addDays, isDay, isoDay } from '../core/dates.ts'
import { checkCopy } from '../core/policy.ts'
import { CTAS, FORMATS, HOOKS, HOOK_LABEL, TEMPLATES, type Brand, type VariantDraft } from '../core/types.ts'
import { seedDemo } from '../demo/seed.ts'
import { hashPassword, hashToken, newToken, RateLimit, verifyPassword } from './auth.ts'
import { tx, type Db } from './db.ts'
import { enqueue, JOB_KINDS, type Job } from './jobs.ts'
import * as store from './store.ts'

/** Anything that can answer a prompt with JSON matching a schema: Claude on the server, or the viewer's Claude in the preview. */
export interface Writer { label: string; json<T>(prompt: Prompt, schema: z.ZodType<T>): Promise<T> }
export class WriterError extends Error {}

export interface Deps {
  db: Db
  writer: () => Writer | null
  connections: { metaLibrary: boolean; metaAds: boolean }
  now?: () => Date
  secureCookies?: boolean
  clientIp?: (c: Context) => string
  /** Signs every request in as this user. Only for the in-browser preview, which has no cookies. */
  fixedUser?: string
  allowSignup?: boolean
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
    if (e instanceof WriterError) return c.json({ error: e.message }, 502)
    console.error(e)
    return c.json({ error: 'Something went wrong on the server.' }, 500)
  })
  app.notFound((c) => c.json({ error: 'No such endpoint.' }, 404))

  // ---------- Sessions ----------

  async function startSession(c: Context, userId: string, days: number) {
    const token = newToken()
    db.run('INSERT INTO sessions VALUES (?,?,?)', await hashToken(token), userId, new Date(now().getTime() + days * 86_400_000).toISOString())
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/', secure: deps.secureCookies ?? false, maxAge: days * 86_400 })
  }
  function createUser(email: string, password: string, brand: Brand, demo: boolean) {
    const userId = store.uid()
    const ws = store.uid()
    tx(db, () => {
      db.run('INSERT INTO users VALUES (?,?,?,?)', userId, email, password, now().toISOString())
      db.run('INSERT INTO workspaces VALUES (?,?,?,?)', ws, userId, JSON.stringify(brand), demo ? 1 : 0)
    })
    return { userId, ws }
  }

  app.get('/health', (c) => { db.get('SELECT 1'); return c.json({ ok: true }) })

  app.post('/auth/signup', async (c) => {
    if (deps.allowSignup === false) throw new HTTPException(403, { message: 'Sign-up is closed on this server.' })
    if (!loginLimit.allow(ip(c))) throw new HTTPException(429, { message: 'Too many attempts. Try again in 15 minutes.' })
    const { email, password } = await read(c, credentials)
    if (db.get('SELECT 1 FROM users WHERE email = ?', email)) throw new HTTPException(409, { message: 'That email already has an account. Sign in instead.' })
    const { userId } = createUser(email, await hashPassword(password), store.EMPTY_BRAND, false)
    await startSession(c, userId, 30)
    return c.json({ ok: true }, 201)
  })

  // Verified against when the email is unknown, so both failures take the same time.
  let decoy: Promise<string> | undefined
  app.post('/auth/login', async (c) => {
    if (!loginLimit.allow(ip(c))) throw new HTTPException(429, { message: 'Too many attempts. Try again in 15 minutes.' })
    const { email, password } = await read(c, credentials.extend({ password: z.string().max(200) }))
    const user = db.get<{ id: string; password: string }>('SELECT id, password FROM users WHERE email = ?', email)
    const ok = await verifyPassword(password, user?.password ?? await (decoy ??= hashPassword(newToken())))
    if (!user || !ok) throw new HTTPException(401, { message: 'That email and password do not match.' })
    await startSession(c, user.id, 30)
    return c.json({ ok: true })
  })

  /** Every visitor gets a private copy of the demo, removed by the server a day later. */
  app.post('/auth/demo', async (c) => {
    if (!demoLimit.allow(ip(c))) throw new HTTPException(429, { message: 'Too many demo workspaces from this address. Try again in an hour.' })
    const { userId, ws } = createUser(`demo-${store.uid()}@demo.invalid`, '!', store.EMPTY_BRAND, true)
    seedDemo(db, ws, today())
    await startSession(c, userId, 1)
    return c.json({ ok: true }, 201)
  })

  app.post('/auth/logout', async (c) => {
    const token = getCookie(c, COOKIE)
    if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', await hashToken(token))
    deleteCookie(c, COOKIE, { path: '/' })
    return c.json({ ok: true })
  })

  app.use(async (c, next) => {
    let userId = deps.fixedUser
    const token = getCookie(c, COOKIE)
    if (!userId && token)
      userId = db.get<{ user_id: string }>('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?', await hashToken(token), now().toISOString())?.user_id
    const ws = userId && store.workspaceOf(db, userId)
    if (!userId || !ws) throw new HTTPException(401, { message: 'Sign in first.' })
    c.set('userId', userId)
    c.set('ws', ws)
    await next()
  })

  // ---------- Shared reads ----------

  const library = (ws: store.Workspace) => scoreLibrary(store.libraryAds(db, ws.id), today())
  const reports = (ws: store.Workspace, days: number) =>
    reportAds(store.ownAds(db, ws.id), store.metricsByAd(db, ws.id), ws.brand, addDays(today(), -days - 1), addDays(today(), -1))
  const useWriter = (ws: store.Workspace) => {
    const w = deps.writer()
    if (w && !aiLimit.allow(ws.id)) throw new HTTPException(429, { message: 'You have used this hour\'s Claude requests. Try again later.' })
    return w
  }

  app.get('/me', (c) => {
    const { brand, demo } = c.get('ws')
    const user = db.get<{ email: string }>('SELECT email FROM users WHERE id = ?', c.get('userId'))
    return c.json({ email: demo ? 'Demo workspace' : user!.email, demo, brand, writer: deps.writer()?.label ?? null, connections: deps.connections, today: today() })
  })

  app.put('/brand', async (c) => {
    const ws = c.get('ws')
    const brand = await read(c, brandSchema)
    db.run('UPDATE workspaces SET brand = ? WHERE id = ?', JSON.stringify(brand), ws.id)
    if (JSON.stringify(brand.angles) !== JSON.stringify(ws.brand.angles)) store.reclassify(db, ws.id, brand)
    return c.json({ brand })
  })

  // ---------- Today ----------

  app.get('/today', (c) => {
    const ws = c.get('ws')
    const t = today()
    const lib = library(ws)
    const rep = reports(ws, 14)
    const cells = gapMap(lib, reports(ws, 60), ws.brand.angles, ws.brand.targetCpa)
    const hidden = new Set(db.all<{ key: string }>('SELECT key FROM dismissals WHERE ws = ? AND until > ?', ws.id, t).map((d) => d.key))
    const all = [...store.metricsByAd(db, ws.id).values()].flat()
    const between = (from: number, to: number) => all.filter((d) => d.date >= addDays(t, -from) && d.date <= addDays(t, -to))
    const byDay = Map.groupBy(between(45, 1), (d) => d.date)
    return c.json({
      actions: nextActions(rep, cells, ws.brand, 14).filter((a) => !hidden.has(a.key)),
      week: total(between(7, 1)),
      previous: total(between(14, 8)),
      daily: [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => { const x = total(d); return { date, spend: x.spend, purchases: x.purchases, cpa: x.cpa.value } }),
      changes: recentChanges(lib, t),
    })
  })

  app.post('/actions/dismiss', async (c) => {
    const { key } = await read(c, z.object({ key: short(200).min(1) }))
    db.run('INSERT OR REPLACE INTO dismissals VALUES (?,?,?)', c.get('ws').id, key, addDays(today(), 7))
    return c.json({ ok: true })
  })
  app.post('/actions/restore', async (c) => {
    const { key } = await read(c, z.object({ key: short(200).min(1) }))
    db.run('DELETE FROM dismissals WHERE ws = ? AND key = ?', c.get('ws').id, key)
    return c.json({ ok: true })
  })

  // ---------- Competitors ----------

  app.get('/library', (c) => {
    const ws = c.get('ws')
    return c.json({ competitors: store.competitors(db, ws.id), ads: library(ws) })
  })

  const competitorInput = z.object({
    name: short(60).min(1), pageId: z.string().regex(/^\d{5,25}$/, 'A page ID is digits only.').nullable(),
    country: z.string().regex(/^[A-Z]{2}$/), palette: palette.optional(),
  })
  const COLOURS = [['#2f6fd0', '#10213f', '#ffd54a'], ['#e9785a', '#3b1712', '#fff1d6'], ['#3a8f6b', '#0f2c20', '#ffe27a'], ['#cfd5da', '#22282d', '#e24b4b'], ['#7a5bb5', '#22143d', '#ffc857']]
  app.post('/competitors', async (c) => {
    const ws = c.get('ws')
    const input = await read(c, competitorInput)
    const count = store.competitors(db, ws.id).length
    if (count >= 25) throw new HTTPException(400, { message: 'You can track up to 25 competitors.' })
    const [ground, ink, accent] = COLOURS[count % COLOURS.length]
    const id = store.uid()
    db.run('INSERT INTO competitors (id, ws, name, page_id, country, palette) VALUES (?,?,?,?,?,?)', id, ws.id, input.name, input.pageId, input.country, JSON.stringify(input.palette ?? { ground, ink, accent }))
    return c.json({ id }, 201)
  })
  app.delete('/competitors/:id', (c) => {
    if (!db.run('DELETE FROM competitors WHERE id = ? AND ws = ?', c.req.param('id'), c.get('ws').id)) throw notFound('Competitor')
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
    if (!store.competitors(db, ws.id).some((x) => x.id === competitorId)) throw notFound('Competitor')
    if (ad.startedOn > today()) throw new HTTPException(400, { message: 'The start date is in the future.' })
    store.upsertLibrary(db, ws.id, ws.brand, competitorId, [{ ...ad, externalId: `manual:${store.uid()}`, snapshotUrl: null }])
    return c.json({ ok: true }, 201)
  })

  app.patch('/library/:id', async (c) => {
    const patch = await read(c, z.object({ saved: z.boolean().optional(), note: short(1000).optional() }))
    const n = db.run('UPDATE library_ads SET saved = coalesce(?, saved), note = coalesce(?, note) WHERE id = ? AND ws = ?',
      patch.saved === undefined ? null : Number(patch.saved), patch.note ?? null, c.req.param('id'), c.get('ws').id)
    if (!n) throw notFound('Ad')
    return c.json({ ok: true })
  })

  app.get('/library/:id/teardown', (c) => {
    const row = db.get<{ teardown: string | null }>('SELECT teardown FROM library_ads WHERE id = ? AND ws = ?', c.req.param('id'), c.get('ws').id)
    if (!row) throw notFound('Ad')
    return c.json({ teardown: row.teardown ? JSON.parse(row.teardown) : null })
  })
  app.post('/library/:id/teardown', async (c) => {
    const ws = c.get('ws')
    const ad = library(ws).find((a) => a.id === c.req.param('id'))
    if (!ad) throw notFound('Ad')
    const writer = useWriter(ws)
    if (!writer) throw new HTTPException(503, { message: 'Teardowns need Claude. Set ANTHROPIC_API_KEY on the server.' })
    const teardown = await writer.json(teardownPrompt(ws.brand, ad), teardownSchema)
    db.run('UPDATE library_ads SET teardown = ? WHERE id = ?', JSON.stringify(teardown), ad.id)
    return c.json({ teardown })
  })

  // ---------- Research ----------

  app.get('/research', (c) => {
    const ws = c.get('ws')
    const lib = library(ws)
    const cells = gapMap(lib, reports(ws, 60), ws.brand.angles, ws.brand.targetCpa)
    return c.json({ cells, gaps: topGaps(cells), proven: lib.filter((a) => a.proven), saved: lib.filter((a) => a.saved) })
  })

  // ---------- Performance ----------

  const windowDays = (c: Context) => z.enum(['7', '14', '30', '60']).catch('30').transform(Number).parse(c.req.query('days'))
  app.get('/performance', (c) => {
    const ws = c.get('ws')
    const days = windowDays(c)
    const ads = reports(ws, days)
    const target = ws.brand.targetCpa
    return c.json({
      days, ads, total: total(ads.map((a) => ({ ...a.totals, date: '' }))),
      breakdown: { hook: breakdown(ads, 'hook', target), angle: breakdown(ads, 'angle', target), format: breakdown(ads, 'format', target) },
    })
  })
  app.get('/performance/:id', (c) => {
    const ws = c.get('ws')
    const ad = store.ownAds(db, ws.id).find((a) => a.id === c.req.param('id'))
    if (!ad) throw notFound('Ad')
    const daily = store.metricsByAd(db, ws.id).get(ad.id) ?? []
    return c.json({ ad, daily, fatigue: fatigue(daily) })
  })
  app.patch('/performance/:id', async (c) => {
    const ws = c.get('ws')
    const p = await read(c, z.object({ hook: z.enum(HOOKS), angle: z.string(), format: z.enum(FORMATS) }))
    if (!ws.brand.angles.some((a) => a.id === p.angle)) throw notFound('Angle')
    if (!db.run('UPDATE own_ads SET hook = ?, angle = ?, format = ?, dna_locked = 1 WHERE id = ? AND ws = ?', p.hook, p.angle, p.format, c.req.param('id'), ws.id)) throw notFound('Ad')
    return c.json({ ok: true })
  })
  app.post('/performance/import', async (c) => {
    const ws = c.get('ws')
    const { csv } = await read(c, z.object({ csv: z.string().min(1) }))
    const rows = parsePerformanceCsv(csv)
    if (!rows.length) throw new ImportError(parseCsv(csv).length > 1 ? 'No row has an ad name.' : 'The file has a header but no rows.')
    return c.json(store.upsertPerformance(db, ws.id, ws.brand, rows))
  })

  // ---------- Studio ----------

  interface VariantRow { id: string; generation_id: string; headline: string; body: string; cta: string; template: string; points: string; rationale: string; status: string }
  const variantOut = (v: VariantRow, brand: Brand) => {
    const draft = { headline: v.headline, body: v.body, cta: v.cta, template: v.template, points: JSON.parse(v.points), rationale: v.rationale } as VariantDraft
    return { id: v.id, status: v.status, ...draft, checks: checkCopy(draft, brand) }
  }
  const myVariant = (c: Context<Env>, id: string) => {
    const v = db.get<VariantRow>('SELECT v.* FROM variants v JOIN generations g ON g.id = v.generation_id WHERE v.id = ? AND g.ws = ?', id, c.get('ws').id)
    if (!v) throw notFound('Variant')
    return v
  }
  interface GenRow { id: string; hook: string; angle: string; audience: string; engine: string; evidence: string; created_at: string }

  app.get('/studio', (c) => {
    const ws = c.get('ws')
    const gens = db.all<GenRow>('SELECT id, hook, angle, audience, engine, evidence, created_at FROM generations WHERE ws = ? ORDER BY created_at DESC, rowid DESC LIMIT 20', ws.id)
    return c.json({
      generations: gens.map((g) => ({
        ...g, evidence: JSON.parse(g.evidence),
        variants: db.all<VariantRow>('SELECT * FROM variants WHERE generation_id = ? ORDER BY position', g.id).map((v) => variantOut(v, ws.brand)),
      })),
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
    const theirs = near(library(ws).filter((a) => a.proven)).slice(0, 5)
    const ours = near(reports(ws, 60)).slice(0, 5)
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
    tx(db, () => {
      db.run('INSERT INTO generations VALUES (?,?,?,?,?,?,?,?)', id, ws.id, input.hook, input.angle, input.audience, writer?.label ?? 'Template writer',
        JSON.stringify({ competitor: theirs.map((a) => ({ id: a.id, label: `${a.competitor}: ${a.headline}`, days: a.days })), own: evidence.own.map(({ id, name, verdict }) => ({ id, label: name, verdict })) }), now().toISOString())
      drafts.forEach((d, i) => db.run("INSERT INTO variants VALUES (?,?,?,?,?,?,?,?,?,'draft')", store.uid(), id, i, d.headline, d.body, d.cta, d.template, JSON.stringify(d.points.slice(0, 3)), d.rationale))
    })
    return c.json({ id }, 201)
  })

  app.patch('/variants/:id', async (c) => {
    const ws = c.get('ws')
    const patch = await read(c, z.object({
      headline: short(200).min(1), body: short(2000), cta: z.enum(CTAS), template: z.enum(TEMPLATES), points: list(3, 80), status: z.enum(['draft', 'approved', 'rejected']),
    }).partial())
    const v = myVariant(c, c.req.param('id'))
    const next: VariantRow = { ...v, ...patch, points: patch.points ? JSON.stringify(patch.points) : v.points }
    const out = variantOut(next, ws.brand)
    const blocked = out.checks.find((x) => x.level === 'block')
    if (blocked) {
      if (patch.status === 'approved') throw new HTTPException(409, { message: blocked.message })
      // An edit that breaks a rule cannot stay approved.
      if (next.status === 'approved') next.status = out.status = 'draft'
    }
    db.run('UPDATE variants SET headline = ?, body = ?, cta = ?, template = ?, points = ?, status = ? WHERE id = ?', next.headline, next.body, next.cta, next.template, next.points, next.status, v.id)
    return c.json({ variant: out })
  })

  app.delete('/studio/:id', (c) => {
    if (!db.run('DELETE FROM generations WHERE id = ? AND ws = ?', c.req.param('id'), c.get('ws').id)) throw notFound('Set')
    return c.json({ ok: true })
  })

  app.get('/variants/:id/creative.svg', (c) => {
    const { brand, demo } = c.get('ws')
    const v = variantOut(myVariant(c, c.req.param('id')), brand)
    const ratio = c.req.query('ratio') ?? '1:1'
    if (!(ratio in RATIOS)) throw new HTTPException(400, { message: 'ratio must be 1:1, 4:5 or 9:16.' })
    c.header('Content-Type', 'image/svg+xml')
    c.header('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'")
    return c.body(renderCreative({ ...v, brand: brand.name, palette: brand.palette, productImage: brand.productImage, art: demo ? 'tiffin' : 'box' }, ratio as Ratio, v.id))
  })

  app.get('/studio/launch-sheet.csv', (c) => {
    const ws = c.get('ws')
    const rows = db.all<VariantRow & { hook: keyof typeof HOOK_LABEL; angle: string }>(
      "SELECT v.*, g.hook, g.angle FROM variants v JOIN generations g ON g.id = v.generation_id WHERE g.ws = ? AND v.status = 'approved' ORDER BY g.created_at DESC, v.position", ws.id)
    const angle = (id: string) => ws.brand.angles.find((a) => a.id === id)?.name ?? id
    c.header('Content-Type', 'text/csv; charset=utf-8')
    c.header('Content-Disposition', 'attachment; filename="launch-sheet.csv"')
    return c.body(toCsv([
      ['Ad name', 'Primary text', 'Headline', 'Call to action', 'Hook', 'Angle', 'Layout'],
      ...rows.map((v, i) => [`${HOOK_LABEL[v.hook]} / ${angle(v.angle)} / ${String(i + 1).padStart(2, '0')}`, v.body, v.headline, v.cta, HOOK_LABEL[v.hook], angle(v.angle), v.template]),
    ]))
  })

  // ---------- Syncs ----------

  app.get('/jobs', (c) => c.json({
    jobs: db.all<Job>('SELECT id, kind, status, attempts, message, created_at, finished_at FROM jobs WHERE ws = ? ORDER BY created_at DESC, rowid DESC LIMIT 15', c.get('ws').id),
  }))
  app.post('/jobs', async (c) => {
    const { kind } = await read(c, z.object({ kind: z.enum(JOB_KINDS) }))
    const ws = c.get('ws')
    if (ws.demo) throw new HTTPException(400, { message: 'The demo workspace uses sample data, so it does not sync.' })
    const id = enqueue(db, ws.id, kind, now())
    deps.onJob?.()
    return c.json({ id }, 202)
  })

  return app
}

/** Clears expired sessions and demo workspaces nobody can sign in to any more. */
export function sweep(db: Db, now: Date): void {
  db.run('DELETE FROM sessions WHERE expires_at <= ?', now.toISOString())
  db.run('DELETE FROM users WHERE id IN (SELECT user_id FROM workspaces WHERE demo = 1) AND id NOT IN (SELECT user_id FROM sessions)')
}
