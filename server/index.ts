import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { createApp, sweep } from '../src/api/app.ts'
import { migrate } from '../src/api/db.ts'
import { enqueueDaily, recover, runDue, type JobKind } from '../src/api/jobs.ts'
import { MetaClient } from '../src/api/meta.ts'
import { claudeWriter } from './claude.ts'
import { openDb } from './node-db.ts'

const env = process.env
const db = openDb(env.DATABASE_PATH ?? 'data/magpie.db')
migrate(db)
recover(db)

const meta = env.META_ACCESS_TOKEN
  ? new MetaClient({ token: env.META_ACCESS_TOKEN, adAccountId: env.META_AD_ACCOUNT_ID, version: env.META_API_VERSION ?? 'v26.0' })
  : null
const kinds: JobKind[] = meta ? ['library', ...(env.META_AD_ACCOUNT_ID ? ['performance' as const] : [])] : []
const writer = env.ANTHROPIC_API_KEY ? claudeWriter(env.CLAUDE_MODEL ?? 'claude-opus-5-6') : null

let busy = false
async function tick() {
  if (busy) return
  busy = true
  try {
    sweep(db, new Date())
    enqueueDaily(db, new Date(), kinds)
    await runDue(db, meta, () => new Date())
  } catch (e) {
    console.error('tick', e)
  } finally {
    busy = false
  }
}
setInterval(tick, 30_000)
void tick()

const api = createApp({
  db,
  writer: () => writer,
  connections: { metaLibrary: !!meta, metaAds: !!meta && !!env.META_AD_ACCOUNT_ID },
  secureCookies: env.NODE_ENV === 'production',
  allowSignup: env.ALLOW_SIGNUP !== 'false',
  // Trust the proxy's header only when told there is one; otherwise any caller could fake an address.
  clientIp: (c) => (env.TRUST_PROXY === 'true' && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) || getConnInfo(c).remote.address || 'unknown',
  onJob: () => void tick(),
})

const app = new Hono()
app.route('/', api)
app.use('*', serveStatic({ root: './dist' }))
app.get('*', serveStatic({ path: './dist/index.html' }))

const port = Number(env.PORT ?? 8787)
const server = serve({ fetch: app.fetch, port }, () => console.log(`Magpie on http://localhost:${port}  claude:${writer ? 'on' : 'off'}  meta:${meta ? 'on' : 'off'}`))
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close(() => process.exit(0)))
