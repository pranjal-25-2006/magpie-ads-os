import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Verdict } from '../src/core/analysis.ts'
import { renderCreative, type Ratio } from '../src/core/creative.ts'
import { HOOK_LABEL, type Brand, type Hook, type Palette, type Template } from '../src/core/types.ts'
import type { Me } from './client.ts'

export type View = 'today' | 'competitors' | 'research' | 'performance' | 'studio' | 'settings'
export interface Seed { hook?: Hook; angle?: string }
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

const VERDICT: Record<Verdict, [string, string]> = {
  scale: ['Scale', 'M4 15l6-7 6 7'], keep: ['Keep running', 'M4 10h12'], cut: ['Cut', 'M5 5l10 10M15 5L5 15'], learning: ['Too early', 'M10 5v5l3 3'],
}
/** A cheap ad whose clicks are fading needs new creative before it needs more budget, so that call wins. */
export function VerdictTag({ v, tired }: { v: Verdict; tired?: boolean }) {
  const [label, icon] = tired && v !== 'cut' ? ['Refresh', 'M15.5 8A6 6 0 1 0 16 11M16 4v4h-4'] : VERDICT[v]
  return <span className={`verdict ${label === 'Refresh' ? 'refresh' : v}`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d={icon} /></svg>{label}</span>
}
export const verdictLabel = (v: Verdict) => VERDICT[v][0]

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
