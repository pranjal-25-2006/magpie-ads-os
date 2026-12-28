import { useState } from 'react'
import type { AdReport } from '../src/core/analysis.ts'
import { FORMATS, FORMAT_LABEL, HOOKS, HOOK_LABEL, type Format, type Hook } from '../src/core/types.ts'
import { CpaRange, Funnel, TimeChart } from './charts.tsx'
import { api, useApi, type AdDetail, type PerformanceData } from './client.ts'
import { count, day, money, pct, plural } from './format.ts'
import { angleName, callOf, CallTag, Creative, Dialog, Dna, Empty, Field, Icon, Load, Panel, Seg, useAction, useApp } from './ui.tsx'

function Import({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const { busy, run, note } = useAction()
  const load = (file?: File) => file && run(async () => {
    const r = await api<{ ads: number; days: number }>('POST', '/performance/import', { csv: await file.text() })
    onDone(`Imported ${plural(r.days, 'day')} of results across ${plural(r.ads, 'ad')}.`)
    onClose()
  })
  return (
    <Dialog title="Import from Ads Manager" onClose={onClose}>
      <ol>
        <li>In Ads Manager, open the Ads tab and pick your dates.</li>
        <li>Choose Breakdown, then By time, then Day.</li>
        <li>Include Amount spent, Impressions, Link clicks, Purchases and Purchases conversion value. Add 3-second video plays and ThruPlays for video.</li>
        <li>Export as CSV and choose the file here. Importing the same days again replaces them.</li>
      </ol>
      <Field label="CSV file"><input id="csv" type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => { void load(e.target.files?.[0]); e.target.value = '' }} /></Field>
      {busy && <p role="status">Reading the file</p>}{note}
    </Dialog>
  )
}

function Detail({ report, onClose, onChange }: { report: AdReport; onClose: () => void; onChange: () => void }) {
  const { me, go, toast } = useApp()
  const { currency, targetCpa, angles } = me.brand
  const { data, error, reload } = useApi<AdDetail>(`/performance/${report.id}`)
  const [dna, setDna] = useState({ hook: report.hook, angle: report.angle, format: report.format })
  const { busy, run, note } = useAction()
  const t = report.totals
  const changed = dna.hook !== report.hook || dna.angle !== report.angle || dna.format !== report.format
  return (
    <Dialog title={report.name} onClose={onClose} wide>
      <div className="split">
        <div><Creative headline={report.headline || report.name} hook={report.hook} brand={me.brand.name} palette={me.brand.palette} image={me.brand.productImage} /><p className="fine">Layout redrawn from the ad's words.</p><p className="copy">{report.body}</p></div>
        <div>
          <p><CallTag call={callOf(report)} /> {report.reason}</p>
          {data?.fatigue && <p><b>Wearing out.</b> Click rate fell {pct(data.fatigue.drop, 0)} since its first week. {' '}<button onClick={() => go('studio', { hook: report.hook, angle: report.angle })}>Make a fresh version</button></p>}
          <dl><dt>Spend</dt><dd>{money(t.spend, currency)}</dd><dt>Purchases</dt><dd>{count(t.purchases)}</dd><dt>Click rate</dt><dd>{pct(t.ctr, 2)}</dd><dt>Clicks that buy</dt><dd>{pct(t.cvr)}</dd><dt>Return on spend</dt><dd>{t.roas === null ? 'n/a' : `${t.roas.toFixed(2)}x`}</dd>
            {t.hookRate !== null && <><dt>Stopped to watch</dt><dd>{pct(t.hookRate, 0)}<small>3-second plays out of impressions</small></dd><dt>Kept watching</dt><dd>{pct(t.holdRate, 0)}<small>ThruPlays out of 3-second plays</small></dd></>}</dl>
          {data ? <><h3>Click rate by day</h3><TimeChart kind="line" label="Click rate" height={160} data={data.daily.map((d) => ({ date: d.date, value: d.impressions ? d.clicks / d.impressions : null }))} format={(n) => pct(n, 1)} />
            <details><summary>Show as a table</summary><div className="scroll"><table><thead><tr><th>Day</th><th>Spend</th><th>Click rate</th><th>Purchases</th></tr></thead><tbody>{data.daily.map((d) => <tr key={d.date}><td>{day(d.date)}</td><td>{money(d.spend, currency)}</td><td>{pct(d.impressions ? d.clicks / d.impressions : null, 2)}</td><td>{count(d.purchases)}</td></tr>)}</tbody></table></div></details></> : <Load error={error} retry={reload} />}
          <h3>How this ad is labelled</h3>
          <div className="pair three">
            <Field label="Hook"><select id="dna-hook" value={dna.hook} onChange={(e) => setDna({ ...dna, hook: e.target.value as Hook })}>{HOOKS.map((h) => <option key={h} value={h}>{HOOK_LABEL[h]}</option>)}</select></Field>
            <Field label="Angle"><select id="dna-angle" value={dna.angle} onChange={(e) => setDna({ ...dna, angle: e.target.value })}>{angles.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
            <Field label="Format"><select id="dna-format" value={dna.format} onChange={(e) => setDna({ ...dna, format: e.target.value as Format })}>{FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select></Field>
          </div>
          {changed && <button className="primary" disabled={busy} onClick={() => run(async () => { await api('PATCH', `/performance/${report.id}`, dna); onChange(); toast('Label saved. Later imports will keep it.') })}>Save labels</button>}
          {note}<p className="fine">Target cost per purchase: {money(targetCpa, currency)}</p>
        </div>
      </div>
    </Dialog>
  )
}

export function Performance() {
  const { me, seed, toast } = useApp()
  const { currency, targetCpa } = me.brand
  const [days, setDays] = useState<'7' | '14' | '30' | '60'>('30')
  const [by, setBy] = useState<'hook' | 'angle' | 'format'>('hook')
  const [importing, setImporting] = useState(false)
  const [open, setOpen] = useState<string | null>(seed?.ad ?? null)
  const { data, error, stale, reload } = useApi<PerformanceData>(`/performance?days=${days}`)
  if (!data) return <Load error={error} retry={reload} />
  const label = (k: string) => (by === 'hook' ? HOOK_LABEL[k as Hook] : by === 'angle' ? angleName(me.brand, k) : FORMAT_LABEL[k as Format])
  const max = Math.max(targetCpa * 2, ...data.ads.map((a) => a.totals.cpa.value ?? 0)) * 1.12
  const rows = data.breakdown[by]
  const best = rows.find((r) => r.verdict === 'scale')
  const current = data.ads.find((a) => a.id === open)
  return (
    <>
      <header className="page">
        <div><h1>{best ? `${label(best.key)} ads sell for the least` : 'Your ads'}</h1><p>Bars show where each ad's cost per purchase probably sits. An ad is only called when its whole bar is on one side of the target.</p></div>
        <p className="row"><Seg label="Period" value={days} onChange={setDays} options={[['7', '7 days'], ['14', '14 days'], ['30', '30 days'], ['60', '60 days']]} /><button onClick={() => setImporting(true)}><Icon name="upload" />Import results</button></p>
      </header>
      {!data.ads.length ? <Empty title="No results in this period"><p>Import a CSV from Ads Manager, or connect Meta in Settings and results arrive each day.</p><button className="primary" onClick={() => setImporting(true)}>Import results</button></Empty> : <div className={`board${stale ? ' stale' : ''}`}>
        <Panel title="From view to sale" sub={`All ads, last ${data.days} days`} className="third"><Funnel currency={me.brand.currency} t={data.total} /></Panel>
        <Panel title={`Cost per purchase, by ${by}`} sub="The bar is the likely range, the line is your target" className="two-thirds" action={<Seg label="Group by" value={by} onChange={setBy} options={[['hook', 'Hook'], ['angle', 'Angle'], ['format', 'Format']]} />}>
          <div className="scroll"><table className="data"><thead><tr><th>{by === 'hook' ? 'Hook' : by === 'angle' ? 'Angle' : 'Format'}</th><th>Spend</th><th>Sales</th><th>Each</th><th className="wide">Likely range</th><th>Call</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.key}><th scope="row">{label(r.key)}<small>{plural(r.ads, 'ad')}</small></th><td>{money(r.totals.spend, currency, true)}</td><td>{count(r.totals.purchases)}</td><td><b>{money(r.totals.cpa.value, currency)}</b></td><td><CpaRange t={r.totals} target={targetCpa} max={max} currency={currency} /></td><td><CallTag call={r.verdict} /></td></tr>)}</tbody></table></div>
          <p className="fine">Ranges are 90% intervals from purchase counts. Audience and budget differ between groups, so treat this as a lead, not a test result.</p>
        </Panel>
        <section className="panel full" aria-label="Ads">
        <div className="ads" role="table" aria-label="Ads by spend">
          <div className="ads-head" role="row"><span role="columnheader">Ad</span><span role="columnheader">Spend</span><span role="columnheader">Cost per purchase</span><span role="columnheader" className="axis"><em style={{ left: `${(targetCpa / max) * 100}%` }}>Target {money(targetCpa, currency)}</em></span><span role="columnheader">Call</span></div>
          {data.ads.map((a) => (
            <div className="ads-row" role="row" key={a.id}>
              <span role="cell" className="ad"><span className="thumb"><Creative headline={a.headline || a.name} hook={a.hook} brand={me.brand.name} palette={me.brand.palette} image={me.brand.productImage} /></span>
                <span><button className="link" onClick={() => setOpen(a.id)}>{a.name}</button><Dna hook={a.hook} angle={a.angle} brand={me.brand} />{a.fatigue && <span className="tired">Wearing out, clicks down {pct(a.fatigue.drop, 0)}</span>}{!a.live && <span className="dna">Not running</span>}</span></span>
              <span role="cell" className="num">{money(a.totals.spend, currency)}</span>
              <span role="cell" className="num strong">{money(a.totals.cpa.value, currency)}</span>
              <span role="cell"><CpaRange t={a.totals} target={targetCpa} max={max} currency={currency} /></span>
              <span role="cell"><CallTag call={callOf(a)} /></span>
            </div>
          ))}
        </div>
        </section>
      </div>}
      {importing && <Import onClose={() => setImporting(false)} onDone={(m) => { void reload(); toast(m) }} />}
      {current && <Detail report={current} onClose={() => setOpen(null)} onChange={reload} />}
    </>
  )
}
