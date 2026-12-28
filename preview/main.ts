import initSqlJs from 'sql.js/dist/sql-asm.js'
import { z } from 'zod'
import { createApp, WriterError, type Writer } from '../src/api/app.ts'
import { migrate, type Db, type Param } from '../src/api/db.ts'
import { uid } from '../src/api/store.ts'
import { isoDay } from '../src/core/dates.ts'
import { seedDemo } from '../src/demo/seed.ts'
import { host } from '../web/client.ts'
import { mount } from '../web/main.tsx'

// The preview runs the real API, on the real schema, inside the page: requests go to the Hono app
// instead of the network, and SQLite runs in memory.

interface Sample { json(input: string): Promise<unknown> }
interface Downloads { save(file: { filename: string; data: Blob }): Promise<void> }
declare global { interface Window { claude?: { use(name: string): Promise<unknown> } } }

const SQL = await initSqlJs()
const raw = new SQL.Database()
const db: Db = {
  all<T>(sql: string, ...p: Param[]) {
    const s = raw.prepare(sql)
    try {
      s.bind(p)
      const out: T[] = []
      while (s.step()) out.push(s.getAsObject() as T)
      return out
    } finally { s.free() }
  },
  get<T>(sql: string, ...p: Param[]) { return this.all<T>(sql, ...p)[0] },
  run(sql, ...p) { raw.run(sql, p); return raw.getRowsModified() },
  exec(sql) { raw.exec(sql) },
}
migrate(db)
const user = uid()
const ws = uid()
const now = new Date()
db.run('INSERT INTO users VALUES (?,?,?,?)', user, 'preview@demo.invalid', '!', now.toISOString())
db.run('INSERT INTO workspaces VALUES (?,?,?,1)', ws, user, '{}')
seedDemo(db, ws, isoDay(now))

let sample: Sample | null = null
const writer: Writer = {
  label: 'Claude',
  async json(prompt, schema) {
    let value: unknown
    try {
      value = await sample!.json(`${prompt.system}\n\nInput:\n${prompt.user}\n\nAnswer with JSON only, matching this schema:\n${JSON.stringify(z.toJSONSchema(schema))}`)
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'not_granted') { sample = null; dispatchEvent(new Event('magpie:refresh')) }
      throw new WriterError(code === 'not_granted' ? 'Claude was not allowed, so the template writer takes over. Press again to use it.' : code === 'rate_limited' ? 'Claude is busy. Try again in a minute.' : 'Claude could not finish this request. Try again.')
    }
    const parsed = schema.safeParse(value)
    if (!parsed.success) throw new WriterError('Claude returned an incomplete answer. Try again.')
    return parsed.data
  },
}
const app = createApp({ db, writer: () => (sample ? writer : null), connections: { metaLibrary: false, metaAds: false }, fixedUser: user })

host.preview = true
host.request = async (path, init) => app.request(path, init)
host.save = async (filename, data) => {
  const downloads = await window.claude?.use('downloads') as Downloads | null | undefined
  if (!downloads) throw new Error('Saving files is not available in this preview.')
  await downloads.save({ filename, data })
}
mount()
void window.claude?.use('sample').then((s) => {
  if (!s) return
  sample = s as Sample
  dispatchEvent(new Event('magpie:refresh'))
})
