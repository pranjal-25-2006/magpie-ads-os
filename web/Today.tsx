import { useState } from 'react'
import type { Action, AdReport, Totals } from '../src/core/analysis.ts'
import { AdMap, Spark, SplitBar, TimeChart } from './charts.tsx'
import { api, useApi, type DayPoint, type TodayData } from './client.ts'
import { AdCard } from './Competitors.tsx'
import { count, day, money, pct, plural, short } from './format.ts'
import { callOf, CALL_LABEL, Creative, Empty, Icon, Load, Panel, Seg, Swatch, useApp, type Call } from './ui.tsx'

type Metric = 'cpa' | 'spend' | 'purchases' | 'roas' | 'ctr'

const CALL_NOTE: Record<Call, string> = { scale: 'Beating the target', keep: 'Close to the target', refresh: 'Working, but wearing out', cut: 'Missing the target', learning: 'Too little spend to judge' }
const CALLS: Call[] = ['scale', 'refresh', 'keep', 'learning', 'cut']

export function Today() {
  const { me, go, toast } = useApp()
  const [days, setDays] = useState<'7' | '14' | '30'>('14')
  const [metric, setMetric] = useState<Metric>('cpa')
  const [every, setEvery] = useState(false)
  const { data, error, stale, reload } = useApi<TodayData>(`/today?days=${days}`)
  if (!data) return <Load error={error} retry={reload} />
  const { currency, targetCpa, name, palette, productImage } = me.brand
  const period = data.days
  const spent = data.now.spend > 0

  if (!spent && !data.actions.length && !data.rivals.length)
    return (
      <Empty title="Start with three things">
        <ol className="steps">
          <li><button onClick={() => go('settings')}>Describe your brand</button> so every check and every ad uses your facts.</li>
          <li><button onClick={() => go('performance')}>Import your ad results</button> from Ads Manager, or connect Meta.</li>
          <li><button onClick={() => go('competitors')}>Add a competitor</button> and the ads you see them running.</li>
        </ol>
      </Empty>
    )

  const decisions = data.actions.filter((a) => a.kind !== 'test')
  const cutting = data.ads.filter((a) => a.live && a.verdict === 'cut')
  const waste = cutting.reduce((s, a) => s + a.totals.spend, 0) / period
  const dismiss = async (a: Action) => {
    await api('POST', '/actions/dismiss', { key: a.key })
    await reload()
    toast('Hidden for 7 days.', () => void api('POST', '/actions/restore', { key: a.key }).then(reload))
  }
  const act = (a: Action) => (a.kind === 'refresh' || a.kind === 'test' ? go('studio', { hook: a.hook, angle: a.angle }) : go('performance', { ad: a.adId }))
  const art = (a: AdReport) => <Creative headline={a.headline || a.name} hook={a.hook} brand={name} palette={palette} image={productImage} />

  const METRICS: Record<Metric, { label: string; get: (t: Totals) => number | null; show: (n: number | null) => string; axis: (n: number) => string; better: 'up' | 'down' | null }> = {
    cpa: { label: 'Cost per purchase', get: (t) => t.cpa.value, show: (n) => money(n, currency), axis: (n) => money(n, currency), better: 'down' },
    spend: { label: 'Spend', get: (t) => t.spend, show: (n) => money(n, currency, true), axis: (n) => money(n, currency, true), better: null },
    purchases: { label: 'Purchases', get: (t) => t.purchases, show: (n) => count(n ?? 0), axis: (n) => count(n), better: 'up' },
    roas: { label: 'Return on spend', get: (t) => t.roas, show: (n) => (n === null ? 'n/a' : `${n.toFixed(2)}x`), axis: (n) => `${n.toFixed(1)}x`, better: 'up' },
    ctr: { label: 'Click rate', get: (t) => t.ctr, show: (n) => pct(n, 2), axis: (n) => pct(n, 1), better: 'up' },
  }
  const m = METRICS[metric]
  const series = (d: DayPoint[]) => d.map((p) => ({ date: p.date, value: p[metric] }))
  const budget = CALLS.map((c) => {
    const ads = data.ads.filter((a) => callOf(a) === c)
    return { key: c, tone: c, label: CALL_LABEL[c], note: `${CALL_NOTE[c]}, ${plural(ads.length, 'ad')}`, value: ads.reduce((s, a) => s + a.totals.spend, 0) }
  })
  const moves = [...data.changes.started.map((ad) => ({ ad, flag: 'New' })), ...data.changes.stopped.map((ad) => ({ ad, flag: 'Stopped' }))]

  return (
    <>
      <header className="page">
        <div><h1>{!spent ? 'No ad results in this period' : cutting.length ? `${money(waste, currency)} a day is going to ads that miss your target` : 'No live ad is clearly missing your target'}</h1>
          <p>{decisions.length ? `${plural(decisions.length, 'ad needs', 'ads need')} a decision.` : 'No ad needs a decision.'} Results to {day(data.daily.at(-1)!.date)}.</p></div>
        <p className="row"><Seg label="Period" value={days} onChange={setDays} options={[['7', '7 days'], ['14', '14 days'], ['30', '30 days']]} /><button className="primary" onClick={() => go('studio')}><Icon name="studio" />Write ads</button></p>
      </header>
      <div className={`board${stale ? ' stale' : ''}`}>
        {spent && <section className="hero" aria-label="Results">
          <div className="kpis" role="group" aria-label="Choose what the chart shows">{(Object.keys(METRICS) as Metric[]).map((k) => {
            const x = METRICS[k], now = x.get(data.now), was = x.get(data.previous)
            const change = now !== null && was ? now / was - 1 : null
            const flat = change !== null && Math.abs(change) < 0.005
            const good = change === null || flat || !x.better ? '' : (change > 0) === (x.better === 'up') ? ' up' : ' down'
            return <button key={k} aria-pressed={k === metric} onClick={() => setMetric(k)}><span>{x.label}</span><b>{x.show(now)}</b><small className={`delta${good}`}>{change === null ? 'Nothing earlier' : flat ? 'No change' : `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change * 100).toFixed(0)}%`}</small></button>
          })}</div>
          <TimeChart kind="line" height={272} label={m.label} data={series(data.daily)} before={data.previous.spend > 0 ? series(data.dailyBefore) : undefined} format={m.axis}
            target={metric === 'cpa' && targetCpa ? targetCpa : undefined} targetLabel={`Target ${money(targetCpa, currency)}`} overIsBad />
          <p className="legend"><span><i className="k-now" />Last {period} days</span>{data.previous.spend > 0 && <span><i className="k-before" />{period} days before</span>}{metric === 'cpa' && <span><i className="k-over" />Above target</span>}</p>
        </section>}
        {spent && <Panel title="Where the budget goes" sub={`Last ${period} days, by what each ad has earned`} className="budget">
          <p className="total">{money(data.now.spend, currency)}</p>
          <SplitBar parts={budget} format={(n) => money(n, currency)} />
        </Panel>}
        {spent && <Panel title="Decisions" sub="Biggest budgets first" className="decide">
          <ul className="actions">
            {(every ? data.actions : data.actions.slice(0, 6)).map((a) => {
              const ad = data.ads.find((x) => x.id === a.adId)
              return (
                <li key={a.key}>
                  <div className="thumb">{ad ? art(ad) : <span className="blank" aria-hidden="true"><Icon name="plus" /></span>}</div>
                  <div><h3><span className={`call tone-${a.kind === 'test' ? 'new' : a.kind}`}>{a.kind === 'test' ? 'Try' : CALL_LABEL[a.kind]}</span> {ad?.name ?? a.title.replace(/^Test /, '').replace(/^./, (s) => s.toUpperCase())}</h3><p>{a.why}</p></div>
                  <div className="row"><button onClick={() => act(a)}>{a.kind === 'refresh' ? 'Write a new one' : a.kind === 'test' ? 'Write this ad' : 'See why'}</button><button className="quiet icon" aria-label={`Hide ${a.title} for 7 days`} title="Hide for 7 days" onClick={() => dismiss(a)}><Icon name="close" /></button></div>
                </li>
              )
            })}
            {!data.actions.length && <li className="none"><p>Nothing to act on. New calls appear here as results come in.</p></li>}
          </ul>
          {data.actions.length > 6 && <button className="quiet more" aria-expanded={every} onClick={() => setEvery(!every)}>{every ? 'Show fewer' : `Show ${data.actions.length - 6} more`}</button>}
        </Panel>}
        {spent && targetCpa > 0 && <Panel title="Every ad on one map" sub="Lower is cheaper per sale, right is more spend" className="map">
          <AdMap ads={data.ads} target={targetCpa} currency={currency} tone={callOf} thumb={art} onOpen={(ad) => go('performance', { ad })} />
          <p className="legend">{CALLS.filter((c) => data.ads.some((a) => callOf(a) === c)).map((c) => <span key={c}><i className={`tone-${c}`} />{CALL_LABEL[c]}</span>)}</p>
        </Panel>}
        <Panel title="Rivals' live ads" sub="Last 12 weeks" className="rivals" action={<button className="quiet" onClick={() => go('competitors')}>All ads</button>}>
          {data.rivals.length ? <ul className="rival-list">{data.rivals.map((r) => { const c = data.changes.started.filter((a) => a.competitorId === r.id).length; return (
            <li key={r.id}><Swatch name={r.name} palette={r.palette} /><span><b>{r.name}</b><small>{plural(r.proven, 'ad')} past 30 days{c ? `, ${c} new this week` : ''}</small></span><Spark values={r.weeks} label={`From ${r.weeks[0]} to ${r.live} live ads in 12 weeks`} /><strong>{r.live}<small>live</small></strong></li>) })}</ul>
            : <p>Track a competitor to see how many ads they keep running.</p>}
        </Panel>
        <Panel title="Reels beating their usual reach" sub="Last 60 days, against each brand's median" className="reels-top" action={<button className="quiet" onClick={() => go('reels')}>All reels</button>}>
          {data.reels.length ? <ol className="top-reels">{data.reels.map((r) => <li key={r.id}><strong>{r.lift!.toFixed(1)}x</strong><div><b>{r.caption || r.transcript.slice(0, 90)}</b><small>{r.competitor}, {short(r.views)} views, {day(r.postedOn)}</small></div></li>)}</ol>
            : <p>Import or sync competitors' reels to see which ideas travel furthest.</p>}
        </Panel>
        <Panel title="What rivals changed this week" className="moves">
          {moves.length ? <div className="grid">{moves.map(({ ad, flag }) => <AdCard key={ad.id} ad={ad} flag={flag} onOpen={() => go('competitors', { ad: ad.id })} />)}</div> : <p>No ads started or stopped in the last 7 days.</p>}
        </Panel>
      </div>
    </>
  )
}
