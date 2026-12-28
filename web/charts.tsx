import { useEffect, useRef, useState } from 'react'
import type { Totals } from '../src/core/analysis.ts'
import { day, money } from './format.ts'

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)))
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

function niceMax(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v || 1))
  return [1, 1.5, 2, 3, 4, 5, 8, 10].map((m) => m * p).find((x) => x >= v)!
}

export interface Series { date: string; value: number | null }

/** One measure over time, as bars or a line, with an optional reference line. Arrow keys move the readout. */
export function TimeChart({ data, kind, label, format, target, targetLabel, height = 190 }: {
  data: Series[]; kind: 'bar' | 'line'; label: string; format: (n: number) => string; target?: number; targetLabel?: string; height?: number
}) {
  const [ref, W] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  if (!data.length) return <div ref={ref} />
  const max = niceMax(Math.max(target ?? 0, ...data.map((d) => d.value ?? 0)))
  const L = 58, R = 10, T = 12, B = 26
  const step = (W - L - R) / data.length
  const x = (i: number) => L + step * (i + 0.5)
  const y = (v: number) => T + (1 - v / max) * (height - T - B)
  const every = Math.ceil(data.length / Math.max(2, Math.floor((W - L) / 84)))
  // Put the target's label at whichever end the data stays further away from it.
  const edge = Math.ceil(data.length / 4)
  const room = (d: Series[]) => Math.min(...d.map((p) => Math.abs((p.value ?? Infinity) - (target ?? 0))))
  const left = room(data.slice(0, edge)) > room(data.slice(-edge))
  let pen = false
  const path = data.map((d, i) => {
    if (d.value === null) { pen = false; return '' }
    const cmd = `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(d.value).toFixed(1)}`
    pen = true
    return cmd
  }).join('')
  const bw = Math.min(24, Math.max(2, step - 2))
  const hit = at === null ? null : data[at]
  return (
    <div className="chart" ref={ref} tabIndex={0} role="img" aria-label={`${label}, ${day(data[0].date)} to ${day(data.at(-1)!.date)}`}
      onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.min(data.length - 1, Math.max(0, Math.floor((e.clientX - r.left - L) / step)))) }}
      onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); setAt((i) => Math.min(data.length - 1, Math.max(0, (i ?? data.length - 1) + d))) } }}>
      <svg width={W} height={height} aria-hidden="true">
        {[0, 0.5, 1].map((f) => <g key={f}><line className="grid" x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} /><text x={L - 8} y={y(max * f) + 4} textAnchor="end">{format(max * f)}</text></g>)}
        {data.map((d, i) => i % every === 0 && <text key={d.date} x={x(i)} y={height - 6} textAnchor="middle">{day(d.date)}</text>)}
        {kind === 'bar'
          ? data.map((d, i) => d.value ? <path key={d.date} className={at === null || at === i ? 'bar' : 'bar dim'} d={`M${x(i) - bw / 2} ${y(0)}V${y(d.value) + 3}q0-3 3-3h${Math.max(0, bw - 6)}q3 0 3 3V${y(0)}z`} /> : null)
          : <path className="line" d={path} />}
        {target !== undefined && <g><line className="target" x1={L} x2={W - R} y1={y(target)} y2={y(target)} /><text className="target-label" x={left ? L + 4 : W - R} y={y(target) - 7} textAnchor={left ? 'start' : 'end'}>{targetLabel}</text></g>}
        {at !== null && kind === 'line' && <line className="cross" x1={x(at)} x2={x(at)} y1={T} y2={height - B} />}
        {hit && hit.value !== null && kind === 'line' && <circle className="dot" cx={x(at!)} cy={y(hit.value)} r="5" />}
      </svg>
      {hit && <div className="tip" style={{ left: Math.min(Math.max(x(at!), 70), W - 70) }}><b>{hit.value === null ? 'No sales' : format(hit.value)}</b> {day(hit.date)}</div>}
    </div>
  )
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
