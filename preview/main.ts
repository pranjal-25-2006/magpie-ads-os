import initdbUrl from '../node_modules/@electric-sql/pglite/dist/initdb.wasm?url'
import dataUrl from '../node_modules/@electric-sql/pglite/dist/pglite.data?url'
import wasmUrl from '../node_modules/@electric-sql/pglite/dist/pglite.wasm?url'
import { z } from 'zod'
import { createApp, WriterError, type Writer } from '../src/api/app.ts'
import { migrate } from '../src/api/db.ts'
import { openPglite } from '../src/api/pglite.ts'
import { uid } from '../src/api/store.ts'
import { isoDay } from '../src/core/dates.ts'
import { seedDemo } from '../src/demo/seed.ts'
import { host } from '../web/client.ts'
import { mount } from '../web/main.tsx'

// The preview runs the real API on a real Postgres, inside the page: requests go to the Hono app
// instead of the network, and the database is Postgres compiled to WebAssembly, held in memory.

interface Sample { json(input: string): Promise<unknown> }
interface Downloads { save(file: { filename: string; data: Blob }): Promise<void> }
declare global { interface Window { claude?: { use(name: string): Promise<unknown> } } }

const status = document.getElementById('boot')!

async function load(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res.arrayBuffer()
}

async function start() {
  const [wasm, initdb, data] = await Promise.all([load(wasmUrl), load(initdbUrl), load(dataUrl)])
  status.textContent = 'Opening the demo workspace'
  const [pgliteWasmModule, initdbWasmModule] = await Promise.all([WebAssembly.compile(wasm), WebAssembly.compile(initdb)])
  const db = await openPglite({ pgliteWasmModule, initdbWasmModule, fsBundle: new Blob([data]) })
  await migrate(db)
  const user = uid()
  const ws = uid()
  const now = new Date()
  await db.run('INSERT INTO users VALUES ($1, $2, $3, $4)', user, 'preview@demo.invalid', '!', now.toISOString())
  await db.run("INSERT INTO workspaces VALUES ($1, $2, '{}', true)", ws, user)
  await seedDemo(db, ws, isoDay(now))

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
        throw new WriterError(code === 'not_granted' ? 'Claude was not allowed, so the built-in writer takes over. Press again to use it.' : code === 'rate_limited' ? 'Claude is busy. Try again in a minute.' : 'Claude could not finish this request. Try again.')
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
}

start().catch((e) => {
  console.error(e)
  status.textContent = 'The preview could not start its database. Reload to try again.'
})
