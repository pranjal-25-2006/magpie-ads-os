import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { AdReport, Totals } from '../src/core/analysis.ts'
import { count, day, money, pct } from './format.ts'

export function useWidth(min = 240) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(min, e.contentRect.width)))
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [min])
  return [ref, w] as const
}

export function niceMax(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v || 1))
  return [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((x) => x >= v * 0.999)!
}

export interface Series { date: string; value: number | null }

/** One measure over time, as bars or a line, with an optional target and an earlier period behind it. Arrow keys move the readout. */
export function TimeChart({ data, before, kind, label, format, target, targetLabel, overIsBad, height = 190 }: {
  data: Series[]; before?: Series[]; kind: 'bar' | 'line'; label: string; format: (n: number) => string; target?: number; targetLabel?: string
  /** shades the part of the line that sits above the target */
  overIsBad?: boolean; height?: number
}) {
  const [ref, W] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const clip = useId()
  if (!data.length) return <div ref={ref} />
  const max = niceMax(Math.max(target ?? 0, ...data.map((d) => d.value ?? 0), ...(before ?? []).map((d) => d.value ?? 0)) || 1)
  const ticks = [0, 0.25, 0.5, 0.75, 1].filter((_, i) => height > 220 || i % 2 === 0)
  const L = 12 + 7.6 * Math.max(...ticks.map((f) => format(max * f).length)), R = 10, T = 14, B = 28
  const step = (W - L - R) / data.length
  const x = (i: number) => L + step * (i + 0.5)
  const y = (v: number) => T + (1 - v / max) * (height - T - B)
  const every = Math.ceil(data.length / Math.max(2, Math.floor((W - L) / 76)))
  // Put the target's label at whichever end the data stays further away from it.
  const edge = Math.ceil(data.length / 4)
  const room = (from: number, to: number) => {
    const gaps = [data, before ?? []].flatMap((s) => s.slice(from, to)).flatMap((p) => (p.value === null ? [] : [p.value - (target ?? 0)]))
    return gaps.some((g) => g > 0) ? 0 : Math.min(...gaps.map(Math.abs)) // the label sits above the line, so anything above it collides
  }
  const left = room(0, edge) > room(data.length - edge, data.length)
  // Days without a value split the line, so nothing is drawn where nothing was measured.
  const runs = (s: Series[]) => {
    const out: [number, number][][] = []
    let open: [number, number][] | null = null
    s.forEach((d, i) => { if (d.value === null) open = null; else { if (!open) out.push(open = []); open.push([x(i), y(d.value)]) } })
    return out
  }
  const line = (r: [number, number][]) => r.length === 1 ? `M${r[0][0] - 2} ${r[0][1]}h4` : 'M' + r.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join('L')
  const lines = runs(data)
  const area = lines.filter((r) => r.length > 1).map((r) => `${line(r)}L${r.at(-1)![0]} ${y(0)}L${r[0][0]} ${y(0)}z`).join('')
  const bw = Math.min(26, Math.max(2, step * 0.66))
  const hit = at === null ? null : data[at]
  const old = at === null ? null : before?.[at]
  return (
    <div className="chart" ref={ref} tabIndex={0} role="img" aria-label={`${label}, ${day(data[0].date)} to ${day(data.at(-1)!.date)}. ${hit ? `${day(hit.date)}: ${hit.value === null ? 'none' : format(hit.value)}` : 'Use the arrow keys to read each day.'}`}
      onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.min(data.length - 1, Math.max(0, Math.floor((e.clientX - r.left - L) / step)))) }}
      onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); setAt((i) => Math.min(data.length - 1, Math.max(0, (i ?? data.length - 1) + d))) } }}>
      <svg width={W} height={height} aria-hidden="true">
        {target !== undefined && <clipPath id={clip}><rect x={L} y={0} width={W - L} height={y(target)} /></clipPath>}
        {ticks.map((f) => <g key={f}><line className="rule" x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} /><text x={L - 10} y={y(max * f) + 4} textAnchor="end">{format(max * f)}</text></g>)}
        {data.map((d, i) => i % every === 0 && <text key={d.date} x={x(i)} y={height - 6} textAnchor="middle">{day(d.date)}</text>)}
        {kind === 'bar'
          ? data.map((d, i) => d.value ? <path key={d.date} className={at === null || at === i ? 'bar' : 'bar dim'} d={`M${x(i) - bw / 2} ${y(0)}V${Math.min(y(0), y(d.value) + 4)}q0-4 4-4h${Math.max(0, bw - 8)}q4 0 4 4V${y(0)}z`} /> : null)
          : <><path className="area" d={area} />{overIsBad && target !== undefined && <path className="over" clipPath={`url(#${clip})`} d={area} />}</>}
        {before && <path className="before" d={runs(before).map(line).join('')} />}
        {kind === 'line' && <path className="line" d={lines.map(line).join('')} />}
        {target !== undefined && <g><line className="target" x1={L} x2={W - R} y1={y(target)} y2={y(target)} /><text className="target-label" x={left ? L + 6 : W - R} y={y(target) - 8} textAnchor={left ? 'start' : 'end'}>{targetLabel}</text></g>}
        {at !== null && kind === 'line' && <line className="cross" x1={x(at)} x2={x(at)} y1={T} y2={height - B} />}
        {hit && hit.value !== null && kind === 'line' && <circle className="dot" cx={x(at!)} cy={y(hit.value)} r="5.5" />}
      </svg>
      {hit && <div className="tip" style={{ left: Math.min(Math.max(x(at!), 84), W - 84) }}><b>{hit.value === null ? 'No sales' : format(hit.value)}</b> {day(hit.date)}{old && <span>{old.value === null ? 'No sales' : format(old.value)} on {day(old.date)}</span>}</div>}
    </div>
  )
}

export function Spark({ values, label }: { values: (number | null)[]; label: string }) {
  const v = values.map((x) => x ?? 0)
  const max = Math.max(...v, 1), n = Math.max(1, v.length - 1)
  const pts = v.map((x, i) => `${((i / n) * 100).toFixed(1)} ${(26 - (x / max) * 22).toFixed(1)}`)
  return <svg className="spark" viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={label}><path className="area" d={`M0 28L${pts.join('L')}L100 28z`} /><path className="line" d={`M${pts.join('L')}`} /></svg>
}

/** Where an ad's cost per purchase probably sits, against the target. All rows share one scale. */
export function CpaRange({ t, target, max, currency }: { t: Totals; target: number; max: number; currency: string }) {
  const at = (v: number) => `${Math.min(100, (v / max) * 100)}%`
  const high = t.cpa.high ?? Infinity // JSON has no Infinity, so an open end arrives as null
  const open = !Number.isFinite(high) || high > max
  const side = high < target ? 'good' : t.cpa.low > target ? 'bad' : 'mid'
  const words = t.cpa.value === null ? 'No purchases yet' : `${money(t.cpa.value, currency)}, likely ${money(t.cpa.low, currency)} to ${Number.isFinite(high) ? money(high, currency) : 'unknown'}`
  return (
    <div className="range" role="img" aria-label={words} title={words}>
      <i className={`span ${side}${open ? ' open' : ''}`} style={{ left: at(t.cpa.low), right: open ? 0 : `calc(100% - ${at(high)})` }} />
      <i className="goal" style={{ left: at(target) }} />
      {t.cpa.value !== null && t.cpa.value <= max && <i className="point" style={{ left: at(t.cpa.value) }} />}
    </div>
  )
}

/** Every ad by what it spent and what a sale cost. The dot is the exact position; the artwork sits as near as it can without covering another. */
export function AdMap({ ads, target, currency, tone, thumb, onOpen }: {
  ads: AdReport[]; target: number; currency: string; tone: (a: AdReport) => string; thumb: (a: AdReport) => ReactNode; onOpen: (id: string) => void
}) {
  const [ref, W] = useWidth(260)
  const shown = ads.filter((a) => a.totals.cpa.value !== null)
  const H = W < 480 ? 330 : 450, S = W < 480 ? 34 : 46
  const L = 58, R = 16, T = 16, B = 44
  const mx = niceMax(Math.max(1, ...shown.map((a) => a.totals.spend)) * 1.05)
  const my = niceMax(Math.max(target * 1.5, ...shown.map((a) => a.totals.cpa.value!)) * 1.06)
  const x = (v: number) => L + (v / mx) * (W - L - R)
  const y = (v: number) => T + (1 - v / my) * (H - T - B)
  const p = shown.map((a) => ({ a, x: x(a.totals.spend), y: y(a.totals.cpa.value!), tx: x(a.totals.spend), ty: y(a.totals.cpa.value!) - S / 2 - 9 }))
  for (let turn = 0; turn < 160; turn++) {
    for (let i = 0; i < p.length; i++) {
      for (let j = 0; j < p.length; j++) {
        if (i === j) continue
        // Two pieces of artwork push each other apart; a dot pushes artwork off itself.
        const pairs: [number, number, number, boolean][] = [[p[j].tx, p[j].ty, S + 5, true], [p[j].x, p[j].y, S / 2 + 8, false]]
        for (const [ox, oy, gap, both] of pairs) {
          const dx = p[i].tx - ox || 0.1, dy = p[i].ty - oy || 0.1
          const px = gap - Math.abs(dx), py = gap - Math.abs(dy)
          if (px <= 0 || py <= 0) continue
          const share = both ? 0.25 : 0.5
          if (px < py) { p[i].tx += Math.sign(dx) * px * share; if (both) p[j].tx -= Math.sign(dx) * px * share }
          else { p[i].ty += Math.sign(dy) * py * share; if (both) p[j].ty -= Math.sign(dy) * py * share }
        }
      }
      p[i].tx = Math.min(W - R - S / 2, Math.max(L + S / 2, p[i].tx))
      p[i].ty = Math.min(H - B - S / 2, Math.max(T + S / 2, p[i].ty))
    }
  }
  const short = (v: number) => money(v, currency, true)
  return (
    <div className="chart admap" ref={ref} style={{ height: H }}>
      <svg width={W} height={H} aria-hidden="true">
        <rect className="zone-bad" x={L} y={T} width={W - L - R} height={y(target) - T} /><rect className="zone-good" x={L} y={y(target)} width={W - L - R} height={H - B - y(target)} />
        {[0, 0.5, 1].map((f) => <g key={f}><text x={L - 8} y={y(my * f) + 4} textAnchor="end">{money(my * f, currency)}</text><text x={x(mx * f)} y={H - B + 18} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>{short(mx * f)}</text></g>)}
        <text x={L + (W - L - R) / 2} y={H - 6} textAnchor="middle" className="axis-name">Spend</text>
        <line className="target" x1={L} x2={W - R} y1={y(target)} y2={y(target)} />
        <text className="target-label" x={L + 7} y={y(target) - 7}>Target {money(target, currency)}</text>
        <text className="zone-name" x={W - R - 8} y={T + 18} textAnchor="end">Costs too much per sale</text><text className="zone-name" x={W - R - 8} y={H - B - 9} textAnchor="end">Beats the target</text>
        {p.map(({ a, ...q }) => <g key={a.id} className={`tone-${tone(a)}`}><line className="lead" x1={q.x} y1={q.y} x2={q.tx} y2={q.ty} /></g>)}
      </svg>
      {p.map(({ a, tx, ty }) => <button key={a.id} className={`pin tone-${tone(a)}`} style={{ left: tx - S / 2, top: ty - S / 2, width: S, height: S }} onClick={() => onOpen(a.id)}
        aria-label={`${a.name}: ${money(a.totals.cpa.value, currency)} per purchase on ${money(a.totals.spend, currency)} spent`}>{thumb(a)}<span className="pin-tip"><b>{a.name}</b>{money(a.totals.cpa.value, currency)} per purchase, {short(a.totals.spend)} spent</span></button>)}
      <svg className="dots" width={W} height={H} aria-hidden="true">{p.map(({ a, x: px, y: py }) => <circle key={a.id} className={`tone-${tone(a)}`} cx={px} cy={py} r="5" />)}</svg>
    </div>
  )
}

/** Money split into parts of one whole, widest first in the order given, each with its own row. */
export function SplitBar({ parts, format }: { parts: { key: string; label: string; note: string; value: number; tone: string }[]; format: (n: number) => string }) {
  const sum = parts.reduce((s, p) => s + p.value, 0) || 1
  const shown = parts.filter((p) => p.value > 0)
  return (
    <div className="split-bar">
      <div className="strip" aria-hidden="true">{shown.map((p) => <i key={p.key} className={`tone-${p.tone}`} style={{ flexGrow: p.value / sum }} />)}</div>
      <ul>{shown.map((p) => <li key={p.key}><i className={`key tone-${p.tone}`} /><span><b>{p.label}</b><small>{p.note}</small></span><span className="amount"><b>{format(p.value)}</b><small>{p.value / sum < 0.01 ? 'Under 1' : Math.round((p.value / sum) * 100)}%</small></span></li>)}</ul>
    </div>
  )
}

/** From view to sale. Bars are on a log scale, because each step is a tiny part of the one before. */
export function Funnel({ t, currency }: { t: Totals; currency: string }) {
  const steps = [
    { name: 'Saw an ad', n: t.impressions, note: 'impressions' },
    { name: 'Clicked', n: t.clicks, note: `${pct(t.ctr, 2)} of impressions` },
    { name: 'Bought', n: t.purchases, note: `${pct(t.cvr, 1)} of clicks` },
  ]
  const top = Math.log10(Math.max(10, t.impressions))
  const each = (n: number, per = 1) => (n ? (t.spend / n) * per : null)
  return <><ol className="funnel">{steps.map((s, i) => <li key={s.name}><span>{s.name}</span><i style={{ width: `${Math.max(6, (Math.log10(Math.max(1, s.n)) / top) * 100)}%` }} className={`f${i}`}><b>{count(s.n)}</b></i><small>{s.note}</small></li>)}</ol>
    <p className="fine">Bars use a log scale, so small steps stay visible.</p>
    <dl className="costs"><div><dt>1,000 views</dt><dd>{money(each(t.impressions, 1000), currency)}</dd></div><div><dt>A click</dt><dd>{money(each(t.clicks), currency)}</dd></div><div><dt>A purchase</dt><dd>{money(t.cpa.value, currency)}</dd></div></dl></>
}
