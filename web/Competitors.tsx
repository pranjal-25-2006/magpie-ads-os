import { useState } from 'react'
import type { ScoredLibraryAd } from '../src/core/analysis.ts'
import type { Teardown } from '../src/core/compose.ts'
import { CTAS, FORMATS, FORMAT_LABEL, HOOKS, HOOK_LABEL, type Format, type Hook } from '../src/core/types.ts'
import { api, useApi, type LibraryData } from './client.ts'
import { day, plural } from './format.ts'
import { Creative, Dialog, Dna, Empty, Field, Load, Seg, useAction, useApp } from './ui.tsx'

export function AdCard({ ad, flag, onOpen }: { ad: ScoredLibraryAd; flag?: string; onOpen?: () => void }) {
  const { me } = useApp()
  const body = (
    <>
      <Creative headline={ad.headline || ad.body.slice(0, 60)} cta={ad.cta} brand={ad.competitor} palette={ad.palette} hook={ad.hook} />
      <span className="card-text">
        <span className="top"><b>{ad.competitor}</b><span>{flag ?? (ad.active ? plural(ad.days, 'day') : `Stopped, ran ${plural(ad.days, 'day')}`)}</span></span>
        <span className="meter" role="img" aria-label={`Strength ${ad.strength} of 100`}><i style={{ width: `${ad.strength}%` }} /></span>
        <Dna hook={ad.hook} angle={ad.angle} brand={me.brand} />
      </span>
    </>
  )
  return onOpen ? <button className="card" onClick={onOpen}>{body}</button> : <div className="card">{body}</div>
}

export function AdDialog({ ad, onClose, onChange }: { ad: ScoredLibraryAd; onClose: () => void; onChange: () => void }) {
  const { me, go, toast } = useApp()
  const saved = useApi<{ teardown: Teardown | null }>(`/library/${ad.id}/teardown`)
  const [fresh, setFresh] = useState<Teardown | null>(null)
  const [note, setNote] = useState(ad.note)
  const { busy, run, note: err } = useAction()
  const t = fresh ?? saved.data?.teardown
  return (
    <Dialog title={`${ad.competitor}: ${ad.headline || 'untitled ad'}`} onClose={onClose} wide>
      <div className="split">
        <div>
          <Creative headline={ad.headline || ad.body.slice(0, 60)} cta={ad.cta} brand={ad.competitor} palette={ad.palette} hook={ad.hook} ratio="4:5" />
          <p className="fine">Layout redrawn from the ad's words, not the original artwork.{ad.snapshotUrl && <> <a href={ad.snapshotUrl} target="_blank" rel="noreferrer">See the original in Meta Ad Library</a></>}</p>
        </div>
        <div>
          <p className="copy">{ad.body}</p>
          <dl>
            <dt>Running</dt><dd>{day(ad.startedOn)} to {ad.active ? 'now' : day(ad.endedOn!)}, {plural(ad.days, 'day')}</dd>
            <dt>Versions</dt><dd>{ad.variants}</dd>
            <dt>Format</dt><dd>{FORMAT_LABEL[ad.format]}</dd>
            <dt>Read as</dt><dd><Dna hook={ad.hook} angle={ad.angle} brand={me.brand} />{ad.evidence.length > 0 && <small>Because it says {ad.evidence.map((e) => `“${e}”`).join(', ')}</small>}</dd>
            <dt>Strength</dt><dd>{ad.strength} of 100<small>70 points for time running, 30 for versions. Meta does not publish competitors' results.</small></dd>
          </dl>
          <Field label="Your note"><textarea id="ad-note" rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== ad.note && run(async () => { await api('PATCH', `/library/${ad.id}`, { note }); onChange() })} /></Field>
          <p className="row">
            <button className="primary" onClick={() => go('studio', { hook: ad.hook, angle: ad.angle })}>Write our version</button>
            <button disabled={busy} onClick={() => run(async () => { await api('PATCH', `/library/${ad.id}`, { saved: !ad.saved }); onChange(); toast(ad.saved ? 'Removed from saved ads.' : 'Saved. Find it in Research.') })}>{ad.saved ? 'Remove from saved' : 'Save this ad'}</button>
            {me.writer && <button disabled={busy} onClick={() => run(async () => setFresh((await api<{ teardown: Teardown }>('POST', `/library/${ad.id}/teardown`, {})).teardown))}>{busy ? 'Claude is reading' : t ? 'Explain again' : 'Explain with Claude'}</button>}
          </p>
          {err}
          {t && <div className="teardown">
            <h3>Why it may work</h3><p>{t.whyItWorks}</p><h3>Who it speaks to</h3><p>{t.audience}</p>
            <h3>How it is built</h3><ol>{t.structure.map((s, i) => <li key={i}>{s}</li>)}</ol>
            <h3>Borrow</h3><p>{t.borrow}</p><h3>Avoid</h3><p>{t.avoid}</p>
          </div>}
        </div>
      </div>
    </Dialog>
  )
}

function AddCompetitor({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('')
  const [pageId, setPageId] = useState('')
  const [country, setCountry] = useState('IE')
  const { busy, run, note } = useAction()
  return (
    <Dialog title="Track a competitor" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api('POST', '/competitors', { name, pageId: pageId.trim() || null, country }); onDone(); onClose() }) }}>
        <Field label="Brand name"><input id="comp-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Facebook page ID (optional)" hint="Needed for automatic sync. It is the number after view_all_page_id= in the brand's Ad Library address."><input id="comp-page" inputMode="numeric" value={pageId} onChange={(e) => setPageId(e.target.value)} /></Field>
        <Field label="Country to check" hint="Meta's API only returns ordinary ads that reached the EU or UK. For other markets, add ads by hand.">
          <select id="comp-country" value={country} onChange={(e) => setCountry(e.target.value)}>{[['IE', 'Ireland'], ['GB', 'United Kingdom'], ['DE', 'Germany'], ['FR', 'France'], ['NL', 'Netherlands'], ['ES', 'Spain'], ['IT', 'Italy']].map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
        </Field>
        {note}<button className="primary" disabled={busy}>Track competitor</button>
      </form>
    </Dialog>
  )
}

function AddAd({ data, onClose, onDone }: { data: LibraryData; onClose: () => void; onDone: () => void }) {
  const { me } = useApp()
  const [f, setF] = useState({ competitorId: data.competitors[0].id, headline: '', body: '', cta: 'Shop now' as string, format: 'image' as Format, startedOn: '', variants: 1 })
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p })
  const { busy, run, note } = useAction()
  return (
    <Dialog title="Add an ad you saw" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { const { competitorId, ...ad } = f; await api('POST', '/library', { competitorId, ad: { ...ad, endedOn: null } }); onDone(); onClose() }) }}>
        <Field label="Competitor"><select id="ad-comp" value={f.competitorId} onChange={(e) => set({ competitorId: e.target.value })}>{data.competitors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Primary text"><textarea id="ad-body" rows={4} required value={f.body} onChange={(e) => set({ body: e.target.value })} /></Field>
        <Field label="Headline"><input id="ad-headline" maxLength={300} value={f.headline} onChange={(e) => set({ headline: e.target.value })} /></Field>
        <div className="pair">
          <Field label="Started running"><input id="ad-start" type="date" required max={me.today} value={f.startedOn} onChange={(e) => set({ startedOn: e.target.value })} /></Field>
          <Field label="Versions"><input id="ad-variants" type="number" min={1} max={500} required value={f.variants} onChange={(e) => set({ variants: Number(e.target.value) })} /></Field>
          <Field label="Format"><select id="ad-format" value={f.format} onChange={(e) => set({ format: e.target.value as Format })}>{FORMATS.map((x) => <option key={x} value={x}>{FORMAT_LABEL[x]}</option>)}</select></Field>
          <Field label="Button"><select id="ad-cta" value={f.cta} onChange={(e) => set({ cta: e.target.value })}>{CTAS.map((x) => <option key={x}>{x}</option>)}</select></Field>
        </div>
        {note}<button className="primary" disabled={busy}>Add ad</button>
      </form>
    </Dialog>
  )
}

export function Competitors() {
  const { toast } = useApp()
  const { data, error, reload } = useApi<LibraryData>('/library')
  const [who, setWho] = useState('all')
  const [hook, setHook] = useState<Hook | 'all'>('all')
  const [state, setState] = useState<'active' | 'proven' | 'all'>('active')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'competitor' | 'ad' | 'manage' | null>(null)
  if (!data) return <Load error={error} retry={reload} />
  const ads = data.ads.filter((a) =>
    (who === 'all' || a.competitorId === who) && (hook === 'all' || a.hook === hook) &&
    (state === 'all' || a.active) && (state !== 'proven' || a.proven) &&
    (!q || `${a.headline} ${a.body}`.toLowerCase().includes(q.toLowerCase())))
  const current = data.ads.find((a) => a.id === open)
  const proven = data.ads.filter((a) => a.active && a.proven).length
  return (
    <>
      <header className="page">
        <div><h1>Competitor ads</h1><p>{proven ? `${plural(proven, 'ad has', 'ads have')} run for 30 days or more and ${proven === 1 ? 'is' : 'are'} still live. Those are the ones worth studying.` : 'Ads that stay live for 30 days or more are the ones worth studying.'}</p></div>
        <p className="row">{data.competitors.length > 0 && <><button onClick={() => setDialog('manage')}>Manage</button><button onClick={() => setDialog('ad')}>Add an ad</button></>}<button className="primary" onClick={() => setDialog('competitor')}>Track a competitor</button></p>
      </header>
      {data.competitors.length === 0
        ? <Empty title="No competitors yet"><p>Track a brand, then add the ads you see it running. With Meta connected, its ads arrive on their own each day.</p></Empty>
        : <>
          <div className="filters">
            <Seg label="Status" value={state} onChange={setState} options={[['active', 'Live now'], ['proven', 'Live 30+ days'], ['all', 'All']]} />
            <select aria-label="Competitor" id="f-who" value={who} onChange={(e) => setWho(e.target.value)}><option value="all">All competitors</option>{data.competitors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <select aria-label="Hook" id="f-hook" value={hook} onChange={(e) => setHook(e.target.value as Hook)}><option value="all">All hooks</option>{HOOKS.map((h) => <option key={h} value={h}>{HOOK_LABEL[h]}</option>)}</select>
            <input aria-label="Search ad text" id="f-q" type="search" placeholder="Search ad text" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {ads.length ? <div className="grid">{ads.map((a) => <AdCard key={a.id} ad={a} onOpen={() => setOpen(a.id)} />)}</div>
            : <Empty title="No ads match"><p>Widen the filters, or add an ad you have seen.</p></Empty>}
        </>}
      {current && <AdDialog ad={current} onClose={() => setOpen(null)} onChange={reload} />}
      {dialog === 'competitor' && <AddCompetitor onClose={() => setDialog(null)} onDone={reload} />}
      {dialog === 'ad' && <AddAd data={data} onClose={() => setDialog(null)} onDone={() => { void reload(); toast('Ad added and classified.') }} />}
      {dialog === 'manage' && <Dialog title="Tracked competitors" onClose={() => setDialog(null)}>
        <ul className="plain">{data.competitors.map((c) => <Manage key={c.id} name={c.name} detail={`${plural(data.ads.filter((a) => a.competitorId === c.id).length, 'ad')}${c.syncedAt ? `, synced ${day(c.syncedAt.slice(0, 10))}` : ''}`} onRemove={async () => { await api('DELETE', `/competitors/${c.id}`); if (who === c.id) setWho('all'); await reload() }} />)}</ul>
      </Dialog>}
    </>
  )
}

function Manage({ name, detail, onRemove }: { name: string; detail: string; onRemove: () => Promise<void> }) {
  const [sure, setSure] = useState(false)
  const { busy, run, note } = useAction()
  return <li><span><b>{name}</b> {detail}</span>{sure
    ? <span className="row"><button className="danger" disabled={busy} onClick={() => run(onRemove)}>Remove {name} and its ads</button><button className="quiet" onClick={() => setSure(false)}>Keep</button></span>
    : <button className="quiet" onClick={() => setSure(true)}>Remove</button>}{note}</li>
}
