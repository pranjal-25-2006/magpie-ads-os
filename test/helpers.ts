import { createApp, type Deps } from '../src/api/app.ts'
import { migrate } from '../src/api/db.ts'
import { openDb } from '../server/node-db.ts'

export const NOW = new Date('2027-01-15T09:00:00Z')

export function setup(over: Partial<Deps> = {}) {
  const db = openDb(':memory:')
  migrate(db)
  const app = createApp({ db, writer: () => null, connections: { metaLibrary: false, metaAds: false }, now: () => NOW, ...over })
  const client = () => {
    let cookie = ''
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api${path}`, {
        method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie }, body: body === undefined ? undefined : JSON.stringify(body),
      })
      const set = res.headers.get('set-cookie')
      if (set) cookie = set.split(';')[0]
      const text = await res.text()
      return { status: res.status, headers: res.headers, text, json: (() => { try { return JSON.parse(text) } catch { return null } })() }
    }
  }
  return { db, app, client }
}
