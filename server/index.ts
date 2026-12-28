import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { createApp, sweep } from '../src/api/app.ts'
import { migrate, type Db } from '../src/api/db.ts'
import { enqueueDaily, runDue, type JobKind } from '../src/api/jobs.ts'
import { MetaClient } from '../src/api/meta.ts'
import { claudeWriter } from './claude.ts'
import { openPostgres } from './postgres.ts'

const env = process.env

async function openDb(): Promise<Db> {
  if (env.DATABASE_URL) return openPostgres(env.DATABASE_URL)
  if (env.NODE_ENV === 'production') {
    console.error('Set DATABASE_URL to your Neon connection string.')
    process.exit(1)
  }
  console.log('No DATABASE_URL, so using a local Postgres in data/pg.')
  const { mkdirSync } = await import('node:fs')
  mkdirSync('data', { recursive: true })
  return (await import('../src/api/pglite.ts')).openPglite({ dataDir: 'data/pg' })
}
const db = await openDb()
await migrate(db)

const meta = env.META_ACCESS_TOKEN
  ? new MetaClient({ token: env.META_ACCESS_TOKEN, adAccountId: env.META_AD_ACCOUNT_ID, igUserId: env.META_IG_USER_ID, version: env.META_API_VERSION ?? 'v26.0' })
  : null
const kinds: JobKind[] = meta ? ['library', ...(env.META_AD_ACCOUNT_ID ? ['performance' as const] : []), ...(env.META_IG_USER_ID ? ['reels' as const] : [])] : []
const writer = env.ANTHROPIC_API_KEY ? claudeWriter(env.CLAUDE_MODEL ?? 'claude-opus-5-6') : null

// The queue is read when a job is added and when one is next due, never on a short poll:
// a steady poll would keep Neon awake and use up its compute hours while nobody is here.
let running = false
let again = false
let timer: NodeJS.Timeout | undefined
async function work() {
  if (running) { again = true; return }
  running = true
  clearTimeout(timer)
  try {
    do {
      again = false
      const next = await runDue(db, meta, () => new Date())
      if (next) timer = setTimeout(work, Math.max(1000, next.getTime() - Date.now()))
    } while (again)
  } catch (e) {
    console.error('jobs', e)
    timer = setTimeout(work, 5 * 60_000)
  } finally {
    running = false
  }
}
async function upkeep() {
  try {
    await sweep(db, new Date())
    await enqueueDaily(db, new Date(), kinds)
  } catch (e) {
    console.error('upkeep', e)
  }
  await work()
}
void upkeep()
setInterval(upkeep, 6 * 3_600_000)

const api = createApp({
  db,
  writer: () => writer,
  connections: { metaLibrary: !!meta, metaAds: !!meta && !!env.META_AD_ACCOUNT_ID, instagram: !!meta && !!env.META_IG_USER_ID },
  secureCookies: env.NODE_ENV === 'production',
  allowSignup: env.ALLOW_SIGNUP !== 'false',
  // Trust the proxy's header only when told there is one; otherwise any caller could fake an address.
  clientIp: (c) => (env.TRUST_PROXY === 'true' && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) || getConnInfo(c).remote.address || 'unknown',
  onJob: () => void work(),
})

const app = new Hono()
app.route('/', api)
app.use('*', serveStatic({ root: './dist' }))
app.get('*', serveStatic({ path: './dist/index.html' }))

const port = Number(env.PORT ?? 8787)
const server = serve({ fetch: app.fetch, port }, () => console.log(`Magpie on http://localhost:${port}`))
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close(() => process.exit(0)))
