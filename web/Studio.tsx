import { useState } from 'react'
import { renderCreative, RATIOS, type Ratio } from '../src/core/creative.ts'
import { CTAS, HOOKS, HOOK_LABEL, TEMPLATES, type Cta, type Hook, type Template } from '../src/core/types.ts'
import { Icon, Swatch } from './ui.tsx'
import { api, host, send, useApi, type Generation, type Variant } from './client.ts'
import { plural } from './format.ts'
import { angleName, Creative, Dialog, Empty, Field, Load, Seg, useAction, useApp } from './ui.tsx'

const TEMPLATE_LABEL: Record<Template, string> = { hero: 'Product hero', split: 'Picture and words', note: 'Note', offer: 'Offer', compare: 'Comparison', proof: 'One big fact' }

async function toPng(svg: string, ratio: Ratio): Promise<Blob> {
  const [w, h] = RATIOS[ratio]
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace('<svg ', `<svg width="${w}" height="${h}" `))}`
  await img.decode()
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h })
  canvas.getContext('2d')!.drawImage(img, 0, 0, w, h)
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The image could not be made.'))), 'image/png'))
}

function Edit({ v, onClose, onSave }: { v: Variant; onClose: () => void; onSave: (p: Partial<Variant>) => Promise<void> }) {
  const { me } = useApp()
  const [f, setF] = useState({ headline: v.headline, body: v.body, cta: v.cta, template: v.template, points: [...v.points, '', '', ''].slice(0, 3) })
  const points = f.points.map((p) => p.trim()).filter(Boolean)
  const { busy, run, note } = useAction()
  return (
    <Dialog title="Edit ad" onClose={onClose} wide>
      <div className="split">
        <Creative {...f} points={points} brand={me.brand.name} palette={me.brand.palette} image={me.brand.productImage} />
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await onSave({ ...f, points }); onClose() }) }}>
          <Field label="Headline" hint={`${f.headline.length} of 40 characters`}><input id="v-head" required maxLength={200} value={f.headline} onChange={(e) => setF({ ...f, headline: e.target.value })} /></Field>
          <Field label="Primary text" hint={`${f.body.length} characters, 125 show before "See more"`}><textarea id="v-body" rows={4} maxLength={2000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          <div className="pair">
            <Field label="Layout"><select id="v-template" value={f.template} onChange={(e) => setF({ ...f, template: e.target.value as Template })}>{TEMPLATES.map((t) => <option key={t} value={t}>{TEMPLATE_LABEL[t]}</option>)}</select></Field>
            <Field label="Button"><select id="v-cta" value={f.cta} onChange={(e) => setF({ ...f, cta: e.target.value as Cta })}>{CTAS.map((c) => <option key={c}>{c}</option>)}</select></Field>
          </div>
          {f.template === 'compare' && f.points.map((p, i) => <Field key={i} label={`Point ${i + 1}`}><input id={`v-point-${i}`} maxLength={80} value={p} onChange={(e) => setF({ ...f, points: f.points.map((x, j) => (j === i ? e.target.value : x)) })} /></Field>)}
          {note}<button className="primary" disabled={busy}>Save changes</button>
        </form>
      </div>
    </Dialog>
  )
}

function VariantCard({ v, ratio, onChange }: { v: Variant; ratio: Ratio; onChange: () => Promise<void> }) {
  const { me, toast } = useApp()
  const { brand } = me
  const [editing, setEditing] = useState(false)
  const { busy, run, note } = useAction()
  const patch = async (p: Partial<Variant>) => { await api('PATCH', `/variants/${v.id}`, p); await onChange() }
  const blocked = v.checks.some((c) => c.level === 'block')
  return (
    <article className={`variant ${v.status}`}>
      <div className="post" aria-label="How the ad reads in a feed">
        <p className="post-head"><Swatch name={brand.name} palette={brand.palette} /><span><b>{brand.name}</b><small>Sponsored</small></span></p>
        <p className="copy">{v.body}</p>
        <Creative {...v} brand={brand.name} palette={brand.palette} image={brand.productImage} ratio={ratio} />
        <p className="post-foot"><b>{v.headline}</b><span>{v.cta}</span></p>
      </div>
      <div className="post-tools">
        <p className="fine">{v.rationale}</p>
        {v.checks.map((c) => <p key={c.message} className={`check ${c.level}`}>{c.level === 'block' ? 'Fix: ' : 'Note: '}{c.message}</p>)}
        <p className="row">
          <button className={v.status === 'approved' ? 'on' : 'primary'} disabled={busy || blocked} onClick={() => run(() => patch({ status: v.status === 'approved' ? 'draft' : 'approved' }))}>{v.status === 'approved' ? 'Approved' : 'Approve'}</button>
          <button onClick={() => setEditing(true)}>Edit</button>
          <button disabled={busy} onClick={() => run(async () => host.save(`${brand.name}-${v.template}-${ratio.replace(':', 'x')}.png`.toLowerCase(), await toPng(renderCreative({ ...v, brand: brand.name, palette: brand.palette, productImage: brand.productImage, art: me.demo ? 'tiffin' : 'box' }, ratio, 'png'), ratio)))}><Icon name="download" />Image</button>
          <button className="quiet" onClick={() => navigator.clipboard.writeText(`${v.body}\n\n${v.headline}\n${v.cta}`).then(() => toast('Copied the ad text.'), () => toast('Copying is blocked here. Select the text instead.'))}>Copy text</button>
        </p>{note}
      </div>
      {editing && <Edit v={v} onClose={() => setEditing(false)} onSave={patch} />}
    </article>
  )
}

function Set_({ g, ratio, onChange }: { g: Generation; ratio: Ratio; onChange: () => Promise<void> }) {
  const { me } = useApp()
  const [sure, setSure] = useState(false)
  const { busy, run, note } = useAction()
  const n = g.evidence.competitor.length + g.evidence.own.length
  return (
    <section className="set panel">
      <header><div><h2>{HOOK_LABEL[g.hook as Hook]} on {angleName(me.brand, g.angle).toLowerCase()}</h2><p>{g.audience && `For ${g.audience.toLowerCase()}. `}{g.engine === 'Claude' ? 'Written by Claude, ' : 'Written '}{new Date(g.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}.</p></div>
        {sure ? <span className="row"><button className="danger" disabled={busy} onClick={() => run(async () => { await api('DELETE', `/studio/${g.id}`); await onChange() })}>Delete these {g.variants.length} ads</button><button className="quiet" onClick={() => setSure(false)}>Keep</button></span> : <button className="quiet" onClick={() => setSure(true)}>Delete set</button>}</header>{note}
      {n > 0 && <details><summary>Based on {plural(n, 'ad')}</summary><ul>
        {g.evidence.competitor.map((e) => <li key={e.id}>{e.label}, live {plural(e.days, 'day')}</li>)}
        {g.evidence.own.map((e) => <li key={e.id}>Ours: {e.label}, called {e.verdict === 'learning' ? 'too early' : e.verdict}</li>)}</ul></details>}
      <div className={`variants r${ratio.replace(':', '')}`}>{g.variants.map((v) => <VariantCard key={v.id} v={v} ratio={ratio} onChange={onChange} />)}</div>
    </section>
  )
}

export function Studio() {
  const { me, seed, go } = useApp()
  const { brand } = me
  const { data, error, reload } = useApi<{ generations: Generation[] }>('/studio')
  const [f, setF] = useState({ hook: seed?.hook ?? ('pain' as Hook), angle: seed?.angle ?? brand.angles[0]?.id ?? '', audience: brand.audiences[0] ?? '', direction: '', count: 3 })
  const [ratio, setRatio] = useState<Ratio>('1:1')
  const { busy, run, note } = useAction()
  if (!brand.name || !brand.angles.length) return <Empty title="Describe your brand first"><p>The studio only uses facts you have entered, so it needs your product, proof points and angles.</p><button className="primary" onClick={() => go('settings')}>Open settings</button></Empty>
  if (!data) return <Load error={error} retry={reload} />
  const approved = data.generations.flatMap((g) => g.variants).filter((v) => v.status === 'approved').length
  return (
    <>
      <header className="page"><div><h1>Ad studio</h1><p>{me.writer ? 'Claude writes from your facts, your results and the competitor ads that lasted.' : 'Turns your facts, angles and offer into ads you can edit, approve and export.'}</p></div>
        <p className="row"><Seg label="Ad size" value={ratio} onChange={setRatio} options={[['1:1', 'Square'], ['4:5', 'Feed 4:5'], ['9:16', 'Story 9:16']]} />
          <button disabled={!approved || busy} onClick={() => run(async () => host.save('launch-sheet.csv', await (await send('GET', '/studio/launch-sheet.csv')).blob()))}><Icon name="download" />Launch sheet ({approved})</button></p></header>
      <div className="studio">
        <form className="brief panel" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api('POST', '/studio/generate', f); await reload() }) }}>
          <h2>New set</h2>
          <fieldset className="chips"><legend>Hook</legend>{HOOKS.map((h) => <button type="button" key={h} aria-pressed={f.hook === h} onClick={() => setF({ ...f, hook: h })}>{HOOK_LABEL[h]}</button>)}</fieldset>
          <Field label="Angle"><select id="s-angle" value={f.angle} onChange={(e) => setF({ ...f, angle: e.target.value })}>{brand.angles.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <Field label="Audience"><input id="s-audience" list="audiences" maxLength={120} value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} /><datalist id="audiences">{brand.audiences.map((a) => <option key={a} value={a} />)}</datalist></Field>
          {me.writer && <Field label="Direction (optional)"><textarea id="s-direction" rows={3} maxLength={500} placeholder="Set it on a rainy Monday" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })} /></Field>}
          <Field label="Versions"><select id="s-count" value={f.count} onChange={(e) => setF({ ...f, count: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</select></Field>
          <button className="primary big" disabled={busy}>{busy ? 'Working' : 'Write ads'}</button>{note}
          <p className="fine">Ads that use a number you have not entered as a fact cannot be approved.</p>
        </form>
        <div>{data.generations.length ? data.generations.map((g) => <Set_ key={g.id} g={g} ratio={ratio} onChange={reload} />) : <Empty title="No ads yet"><p>Pick a hook and an angle, then write your first set.</p></Empty>}</div>
      </div>
    </>
  )
}
