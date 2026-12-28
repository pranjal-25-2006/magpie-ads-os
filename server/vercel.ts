// The API as one Vercel function, for the public demo. `npm run build:vercel` bundles this file; the web app is served as static files.
import { getRequestListener } from '@hono/node-server'
import { createApp, sweep } from '../src/api/app.ts'
import { migrate } from '../src/api/db.ts'
import { openPostgres } from './postgres.ts'

async function start(url: string) {
  const db = openPostgres(url)
  await migrate(db)
  const api = createApp({
    db, writer: () => null, connections: { metaLibrary: false, metaAds: false },
    secureCookies: true, allowSignup: false, demoOnly: true, clientIp: (c) => c.req.header('x-real-ip') ?? 'unknown',
  })
  return async (req: Request) => {
    // No timer runs here, so a new visitor pays for clearing out the copies that have expired.
    if (req.method === 'POST' && new URL(req.url).pathname === '/api/auth/demo') await sweep(db, new Date()).catch((e) => console.error('sweep', e))
    return api.fetch(req)
  }
}

let ready: ReturnType<typeof start> | undefined
export default getRequestListener(async (req) => {
  const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL
  if (!url) return Response.json({ error: 'No database is connected yet. Add Neon to this project in Vercel under Storage, then redeploy.' }, { status: 503 })
  // Started once per copy of the function and kept between requests. A failed start is tried again on the next one.
  const handle = await (ready ??= start(url).catch((e) => { ready = undefined; throw e }))
  return handle(req)
})
