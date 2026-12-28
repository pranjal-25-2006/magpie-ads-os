import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AdReport, Verdict } from '../src/core/analysis.ts'
import { renderCreative, type Ratio } from '../src/core/creative.ts'
import { HOOK_LABEL, type Brand, type Hook, type Palette, type Template } from '../src/core/types.ts'
import type { Me } from './client.ts'

export type View = 'today' | 'competitors' | 'reels' | 'research' | 'performance' | 'studio' | 'settings'
/** What a screen should open with. `ad` is an ad id to show straight away. */
export interface Seed { hook?: Hook; angle?: string; ad?: string }
interface Ctx { me: Me; reloadMe: () => Promise<void>; go: (v: View, seed?: Seed) => void; seed: Seed | null; toast: (message: string, undo?: () => void) => void }
export const AppContext = createContext<Ctx>(null as never)
export const useApp = () => useContext(AppContext)

export const angleName = (brand: Brand, id: string) => brand.angles.find((a) => a.id === id)?.name ?? id

const LAYOUT: Record<Hook, Template> = { pain: 'note', question: 'note', proof: 'proof', comparison: 'split', offer: 'offer', demo: 'hero', founder: 'note', result: 'split' }

export function Creative({ headline, cta = 'Shop now', points = [], brand, palette, template, hook, ratio, image }: {
  headline: string; cta?: string; points?: string[]; brand: string; palette: Palette; template?: Template; hook?: Hook; ratio?: Ratio; image?: string
}) {
  const id = useId()
  const { me } = useApp()
  const svg = useMemo(
    () => renderCreative({ template: template ?? LAYOUT[hook ?? 'demo'], headline, cta, points, brand, palette, productImage: image, art: me.demo ? 'tiffin' : 'box' }, ratio, `c${id}`),
    [headline, cta, points.join('|'), brand, palette, template, hook, ratio, image, me.demo, id])
  // renderCreative escapes every string it is given and accepts only hex colours and data: images.
  return <div className="creative" dangerouslySetInnerHTML={{ __html: svg }} />
}

/** A cheap ad whose clicks are fading needs new creative before it needs more budget, so that call wins. */
export type Call = Verdict | 'refresh'
export const callOf = (a: Pick<AdReport, 'verdict' | 'fatigue'>): Call => (a.fatigue && a.verdict !== 'cut' ? 'refresh' : a.verdict)
export const CALL_LABEL: Record<Call, string> = { scale: 'Scale', keep: 'Keep', cut: 'Cut', learning: 'Too early', refresh: 'Refresh' }
export const CallTag = ({ call }: { call: Call }) => <span className={`call tone-${call}`}>{CALL_LABEL[call]}</span>

const ICONS = {
  today: 'M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z', performance: 'M4 20V4M4 20h16M8 15l4-5 3 3 5-7',
  competitors: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1-4 4-6 8-6s7 2 8 6', reels: 'M5 4h14v16H5zM10.5 9v6l5-3z', research: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM16.5 13.5v6M13.5 16.5h6',
  studio: 'M4 20l1-5L16 4l4 4L9 19zM13 7l4 4', settings: 'M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14', upload: 'M12 16V5M7 9l5-5 5 5M5 20h14', star: 'M12 4l2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.7-5 2.7 1.1-5.5L4 9.7 9.6 9z', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5', moon: 'M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 16.8v.1', out: 'M14 4h5v16h-5M4 12h10M10 8l4 4-4 4', heart: 'M12 20S4 15 4 9.5A4 4 0 0 1 12 8a4 4 0 0 1 8 1.5C20 15 12 20 12 20z', comment: 'M4 5h16v11H10l-4 4v-4H4z',
} as const
export const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>

export const Swatch = ({ name, palette }: { name: string; palette: Palette }) => <span className="swatch" style={{ background: palette.ink, color: palette.ground }} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>

export function Panel({ title, sub, action, className = '', children }: { title: string; sub?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`panel ${className}`}><header><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>{action}</header>{children}</section>
}

export const Dna = ({ hook, angle, format, brand }: { hook: Hook; angle: string; format?: string; brand: Brand }) => (
  <span className="dna">{HOOK_LABEL[hook]}, {angleName(brand, angle).toLowerCase()}{format ? `, ${format.toLowerCase()}` : ''}</span>
)

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close() }}>
      <div className="dialog-in">
        <header><h2>{title}</h2><button className="quiet" onClick={() => ref.current?.close()}>Close</button></header>
        {children}
      </div>
    </dialog>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  )
}

export const Empty = ({ title, children }: { title: string; children: ReactNode }) => <div className="empty"><h2>{title}</h2>{children}</div>

export function Load({ error, retry }: { error: string | null; retry: () => void }) {
  return error ? <div className="empty" role="alert"><h2>This page did not load</h2><p>{error}</p><button onClick={retry}>Try again</button></div> : <p className="loading" role="status">Loading</p>
}

/** Runs an async action with a busy flag and shows its error next to the control that caused it. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try { await fn() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return { busy, error, run, note: error ? <p className="error" role="alert">{error}</p> : null }
}
