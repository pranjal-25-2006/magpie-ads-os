import { useEffect, useState } from 'react'
import type { Angle, Brand } from '../src/core/types.ts'
import { api, useApi, type JobsData } from './client.ts'
import { Creative, Field, useAction, useApp } from './ui.tsx'

const toLines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const toWords = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
const slug = (s: string, taken: string[]) => {
  const base = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 34) || 'angle'
  for (let i = 1, id = base; ; id = `${base}-${++i}`) if (!taken.includes(id)) return id
}

async function readImage(file: File): Promise<string> {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('That file is not an image this browser can read.') })
  const scale = Math.min(1, 900 / Math.max(bmp.width, bmp.height))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) })
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  const webp = canvas.toDataURL('image/webp', 0.88) // keeps transparency, and falls back to PNG where unsupported
  if (webp.length > 1_500_000) throw new Error('That image is too large. Try a smaller one.')
  return webp
}

export function Settings() {
  const { me, reloadMe, toast } = useApp()
  const b = me.brand
  const [f, setF] = useState(() => ({
    ...b, price: String(b.price || ''), targetCpa: String(b.targetCpa || ''), audiences: b.audiences.join('\n'), proofPoints: b.proofPoints.join('\n'), bannedWords: b.bannedWords.join(', '),
    angles: (b.angles.length ? b.angles : [{ id: '', name: '', keywords: [], pain: '', payoff: '' }]).map((a: Angle) => ({ ...a, keywords: a.keywords.join(', ') })),
  }))
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p })
  const setAngle = (i: number, p: Partial<(typeof f.angles)[number]>) => set({ angles: f.angles.map((a, j) => (j === i ? { ...a, ...p } : a)) })
  const { busy, run, note } = useAction()
  const image = useAction()
  const save = () => run(async () => {
    const taken: string[] = f.angles.map((a) => a.id).filter(Boolean)
    const angles = f.angles.filter((a) => a.name.trim()).map((a) => {
      const id = a.id || slug(a.name, taken)
      taken.push(id)
      return { ...a, id, keywords: toWords(a.keywords) }
    })
    if (!angles.length) throw new Error('Add at least one selling angle.')
    const brand: Brand = { ...f, price: Number(f.price) || 0, targetCpa: Number(f.targetCpa) || 0, audiences: toLines(f.audiences), proofPoints: toLines(f.proofPoints), bannedWords: toWords(f.bannedWords), angles }
    await api('PUT', '/brand', brand)
    setF({ ...f, angles: angles.map((a) => ({ ...a, keywords: a.keywords.join(', ') })) })
    await reloadMe()
    toast('Brand saved.')
  })

  const jobs = useApi<JobsData>('/jobs')
  const pending = jobs.data?.jobs.some((j) => j.status === 'queued' || j.status === 'running')
  const reloadJobs = jobs.reload
  useEffect(() => { if (!pending) return; const t = setInterval(reloadJobs, 4000); return () => clearInterval(t) }, [pending, reloadJobs])
  const sync = useAction()
  const start = (kind: string) => sync.run(async () => { await api('POST', '/jobs', { kind }); await jobs.reload() })
  const { metaLibrary, metaAds, instagram } = me.connections

  return (
    <>
      <header className="page"><div><h1>Settings</h1><p>Every check and every ad draws on what you enter here.</p></div></header>
      <form className="settings" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <section className="panel"><h2>Brand</h2>
          <div className="pair">
            <Field label="Name"><input id="b-name" required maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="Currency"><select id="b-currency" value={f.currency} onChange={(e) => set({ currency: e.target.value })}>{['INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'CAD', 'SGD'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Price"><input id="b-price" type="number" min={0} step="any" value={f.price} onChange={(e) => set({ price: e.target.value })} /></Field>
            <Field label="Target cost per purchase" hint="The most you can pay for one sale and still be happy"><input id="b-cpa" type="number" min={0} step="any" required value={f.targetCpa} onChange={(e) => set({ targetCpa: e.target.value })} /></Field>
          </div>
          <Field label="What you sell"><input id="b-product" maxLength={300} value={f.product} onChange={(e) => set({ product: e.target.value })} /></Field>
          <Field label="Current offer"><input id="b-offer" maxLength={120} value={f.offer} onChange={(e) => set({ offer: e.target.value })} /></Field>
          <Field label="Facts you can prove, one per line" hint="Ads may only use numbers that appear here, in the price or in the offer"><textarea id="b-proof" rows={5} value={f.proofPoints} onChange={(e) => set({ proofPoints: e.target.value })} /></Field>
          <Field label="Audiences, one per line"><textarea id="b-aud" rows={3} value={f.audiences} onChange={(e) => set({ audiences: e.target.value })} /></Field>
          <Field label="Voice"><input id="b-voice" maxLength={300} value={f.voice} onChange={(e) => set({ voice: e.target.value })} /></Field>
          <Field label="Words never to use, separated by commas"><input id="b-ban" value={f.bannedWords} onChange={(e) => set({ bannedWords: e.target.value })} /></Field>
        </section>
        <section className="panel"><h2>Look</h2>
          <div className="look">
            <div>{([['ground', 'Background'], ['ink', 'Dark colour'], ['accent', 'Accent']] as const).map(([k, l]) => <Field key={k} label={l}><input id={`b-${k}`} type="color" value={f.palette[k]} onChange={(e) => set({ palette: { ...f.palette, [k]: e.target.value } })} /></Field>)}
              <Field label="Product photo" hint="A cut-out on a transparent background works best"><input id="b-image" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const file = e.target.files?.[0]; if (file) void image.run(async () => set({ productImage: await readImage(file) })) }} /></Field>
              {f.productImage && <button type="button" className="quiet" onClick={() => set({ productImage: '' })}>Remove photo</button>}{image.note}</div>
            <Creative template="hero" headline={f.proofPoints.split('\n')[0] || 'Your headline here'} brand={f.name || 'Your brand'} palette={f.palette} image={f.productImage} />
          </div>
        </section>
        <section className="panel"><h2>Selling angles</h2><p>The reasons people buy. Keywords sort every ad into one of these, so changing them re-reads your whole library.</p>
          {f.angles.map((a, i) => <fieldset key={i}><legend>{a.name || 'New angle'}</legend><div className="pair">
            <Field label="Name"><input id={`a-name-${i}`} maxLength={40} value={a.name} onChange={(e) => setAngle(i, { name: e.target.value })} /></Field>
            <Field label="Keywords, separated by commas"><input id={`a-key-${i}`} value={a.keywords} onChange={(e) => setAngle(i, { keywords: e.target.value })} /></Field>
            <Field label="The pain" hint="Finish the sentence: Tired of..."><input id={`a-pain-${i}`} required={!!a.name} maxLength={80} value={a.pain} onChange={(e) => setAngle(i, { pain: e.target.value })} /></Field>
            <Field label="The payoff" hint="Finish the sentence: You get..."><input id={`a-pay-${i}`} required={!!a.name} maxLength={80} value={a.payoff} onChange={(e) => setAngle(i, { payoff: e.target.value })} /></Field>
          </div>{f.angles.length > 1 && <button type="button" className="quiet" onClick={() => set({ angles: f.angles.filter((_, j) => j !== i) })}>Remove angle</button>}</fieldset>)}
          {f.angles.length < 8 && <button type="button" onClick={() => set({ angles: [...f.angles, { id: '', name: '', keywords: '', pain: '', payoff: '' }] })}>Add an angle</button>}
        </section>
        <div className="savebar">{note}<button className="primary big" disabled={busy}>Save brand</button></div>
      </form>
      <section className="panel connections"><h2>Connections</h2>
        <ul className="plain conn">
          {me.writer && <li><span><b>Claude</b> Connected. Writes ads and explains competitor ads.</span></li>}
          <li><span><b>Meta Ad Library</b> {metaLibrary ? 'Connected. Checks each competitor with a page ID once a day.' : 'Not connected. Set META_ACCESS_TOKEN on the server. It covers ads that reached the EU or UK.'}</span>{metaLibrary && !me.demo && <button disabled={sync.busy || pending} onClick={() => start('library')}>Sync now</button>}</li>
          <li><span><b>Meta ad account</b> {metaAds ? 'Connected, read only. Results refresh once a day.' : 'Not connected. Set META_AD_ACCOUNT_ID on the server, or import a CSV.'}</span>{metaAds && !me.demo && <button disabled={sync.busy || pending} onClick={() => start('performance')}>Sync now</button>}</li>
          <li><span><b>Instagram reels</b> {instagram ? 'Connected. Reads the reels of each competitor with a handle once a day.' : 'Not connected. Set META_IG_USER_ID on the server, or import a CSV.'}</span>{instagram && !me.demo && <button disabled={sync.busy || pending} onClick={() => start('reels')}>Sync now</button>}</li>
        </ul>{sync.note}
        {!!jobs.data?.jobs.length && <div className="scroll"><table><thead><tr><th>Sync</th><th>Started</th><th>Status</th><th>Result</th></tr></thead><tbody>{jobs.data.jobs.map((j) => <tr key={j.id}><td>{{ library: 'Ad Library', performance: 'Ad account', reels: 'Reels' }[j.kind]}</td><td>{new Date(j.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</td><td>{j.status === 'queued' && j.attempts ? 'Retrying' : { queued: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed' }[j.status]}</td><td>{j.message}</td></tr>)}</tbody></table></div>}
      </section>
    </>
  )
}
