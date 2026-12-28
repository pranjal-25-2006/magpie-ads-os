import type { Action, Totals } from '../src/core/analysis.ts'
import { TimeChart } from './charts.tsx'
import { api, useApi, type PerformanceData, type TodayData } from './client.ts'
import { count, day, money, plural } from './format.ts'
import { AdCard } from './Competitors.tsx'
import { Creative, Empty, Load, useApp } from './ui.tsx'

const VERB: Record<Action['kind'], string> = { scale: 'Raise its budget', cut: 'Turn it off', refresh: 'Make a fresh version', test: 'Write this ad' }

function Stat({ label, value, now, before, lowerIsBetter }: { label: string; value: string; now: number | null; before: number | null; lowerIsBetter?: boolean }) {
  const change = now !== null && before ? now / before - 1 : null
  const flat = change === null || Math.abs(change) < 0.005
  const tone = flat || Math.abs(change!) < 0.1 || lowerIsBetter === undefined ? '' : (change! < 0) === lowerIsBetter ? 'good' : 'bad'
  return <div className="stat"><span>{label}</span><b>{value}</b><small className={tone}>{change === null ? 'No earlier week' : flat ? 'Level with last week' : `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change * 100).toFixed(0)}% on last week`}</small></div>
}

export function Today() {
  const { me, go, toast } = useApp()
  const { data, error, reload } = useApi<TodayData>('/today')
  const perf = useApi<PerformanceData>('/performance?days=14')
  if (!data) return <Load error={error} retry={reload} />
  const { currency, targetCpa } = me.brand

  if (!data.daily.length && !data.actions.length && !data.changes.started.length)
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
  const dismiss = async (a: Action) => {
    await api('POST', '/actions/dismiss', { key: a.key })
    await reload()
    toast('Hidden for 7 days.', () => void api('POST', '/actions/restore', { key: a.key }).then(reload))
  }
  const act = (a: Action) => (a.kind === 'refresh' || a.kind === 'test' ? go('studio', { hook: a.hook, angle: a.angle }) : go('performance'))
  const w: Totals = data.week, p: Totals = data.previous

  return (
    <>
      <header className="page"><h1>{decisions.length ? `${plural(decisions.length, 'ad needs', 'ads need')} a decision today` : 'No ad needs a decision today'}</h1></header>
      <div className="today">
        <section aria-label="What to do next">
          <ul className="actions">
            {data.actions.map((a) => {
              const ad = perf.data?.ads.find((x) => x.id === a.adId)
              return (
                <li key={a.key} className={a.kind}>
                  <div className="thumb">{ad ? <Creative headline={ad.headline || ad.name} hook={ad.hook} brand={me.brand.name} palette={me.brand.palette} image={me.brand.productImage} /> : <span className="blank" aria-hidden="true">+</span>}</div>
                  <div><h2>{a.title}</h2><p>{a.why}</p>
                    <p className="row"><button className={a.kind === 'refresh' || a.kind === 'test' ? 'primary' : ''} onClick={() => act(a)}>{a.kind === 'scale' || a.kind === 'cut' ? 'See the numbers' : VERB[a.kind]}</button><button className="quiet" onClick={() => dismiss(a)}>Not now</button></p></div>
                </li>
              )
            })}
            {!data.actions.length && <li><p>Nothing to act on. New calls appear here as results come in.</p></li>}
          </ul>
        </section>
        <section className="numbers" aria-label="Last 7 days">
          <div className="stats">
            <Stat label="Spend, last 7 days" value={money(w.spend, currency, true)} now={w.spend} before={p.spend} />
            <Stat label="Purchases" value={count(w.purchases)} now={w.purchases} before={p.purchases} lowerIsBetter={false} />
            <Stat label="Cost per purchase" value={money(w.cpa.value, currency)} now={w.cpa.value} before={p.cpa.value} lowerIsBetter />
            <Stat label="Return on spend" value={w.roas ? `${w.roas.toFixed(2)}x` : 'n/a'} now={w.roas} before={p.roas} lowerIsBetter={false} />
          </div>
          <h3>Cost per purchase by day</h3>
          <TimeChart kind="line" label="Cost per purchase" data={data.daily.map((d) => ({ date: d.date, value: d.cpa }))} format={(n) => money(n, currency)} target={targetCpa || undefined} targetLabel={`Target ${money(targetCpa, currency)}`} />
          <h3>Spend by day</h3>
          <TimeChart kind="bar" label="Spend" height={150} data={data.daily.map((d) => ({ date: d.date, value: d.spend }))} format={(n) => money(n, currency, true)} />
          <details><summary>Show as a table</summary><div className="scroll"><table><thead><tr><th>Day</th><th>Spend</th><th>Purchases</th><th>Cost per purchase</th></tr></thead><tbody>{data.daily.map((d) => <tr key={d.date}><td>{day(d.date)}</td><td>{money(d.spend, currency)}</td><td>{count(d.purchases)}</td><td>{money(d.cpa, currency)}</td></tr>)}</tbody></table></div></details>
        </section>
      </div>
      <section className="band">
        <h2>What competitors changed this week</h2>
        <div className="grid">
          {data.changes.started.map((a) => <AdCard key={a.id} ad={a} flag="New" />)}
          {data.changes.stopped.map((a) => <AdCard key={a.id} ad={a} flag="Stopped" />)}
        </div>
        {!data.changes.started.length && !data.changes.stopped.length && <p>No ads started or stopped in the last 7 days.</p>}
      </section>
    </>
  )
}
