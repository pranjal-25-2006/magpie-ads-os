import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, ApiError, host, type Me } from './client.ts'
import { Competitors } from './Competitors.tsx'
import { Performance } from './Performance.tsx'
import { Research } from './Research.tsx'
import { Settings } from './Settings.tsx'
import { SignIn } from './SignIn.tsx'
import { Studio } from './Studio.tsx'
import { Today } from './Today.tsx'
import { AppContext, Load, type Seed, type View } from './ui.tsx'
import './style.css'

const VIEWS: [View, string, () => React.JSX.Element][] = [
  ['today', 'Today', Today], ['competitors', 'Competitors', Competitors], ['research', 'Research', Research],
  ['performance', 'Performance', Performance], ['studio', 'Studio', Studio], ['settings', 'Settings', Settings],
]
// "settings" is a reserved hash on some hosts, so the address uses "setup".
const hashOf = (v: View) => (v === 'settings' ? '#setup' : `#${v}`)
const viewNow = (): View => VIEWS.find(([v]) => hashOf(v) === location.hash)?.[0] ?? 'today'

export const Logo = () => (
  <svg className="logo" viewBox="0 0 40 28" aria-hidden="true"><path className="bird" d="M2 22C8 9 16 3 25 3l13 6-9 3c0 9-6 13-14 13z" /><path className="wing" d="M9 21c8-2 13-6 16-12-10 0-14 4-16 12z" /><circle cx="28" cy="7" r="1.4" fill="#fff" /></svg>
)

function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [state, setState] = useState<'loading' | 'out' | 'in' | 'error'>('loading')
  const [error, setError] = useState('')
  const [view, setView] = useState(viewNow)
  const [seed, setSeed] = useState<Seed | null>(null)
  const [toast, setToast] = useState<{ message: string; undo?: () => void } | null>(null)
  const timer = useRef(0)
  const main = useRef<HTMLElement>(null)

  const reloadMe = useCallback(async () => {
    try {
      setMe(await api<Me>('GET', '/me'))
      setState('in')
    } catch (e) {
      if ((e as ApiError).status === 401) setState('out')
      else { setError((e as Error).message); setState('error') }
    }
  }, [])
  useEffect(() => {
    void reloadMe()
    const on = () => void reloadMe()
    addEventListener('magpie:refresh', on)
    return () => removeEventListener('magpie:refresh', on)
  }, [reloadMe])
  useEffect(() => { document.querySelector('.tabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [view, state])
  useEffect(() => {
    const on = () => { setView(viewNow()); window.scrollTo(0, 0) }
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])

  if (state === 'loading') return <p className="loading" role="status">Loading</p>
  if (state === 'error') return <Load error={error} retry={() => { setState('loading'); void reloadMe() }} />
  if (state === 'out' || !me) return <SignIn onDone={reloadMe} />

  const Page = VIEWS.find(([v]) => v === view)![2]
  const go = (v: View, s?: Seed) => { setSeed(s ?? null); location.hash = hashOf(v); main.current?.focus() }
  const show = (message: string, undo?: () => void) => {
    clearTimeout(timer.current)
    setToast({ message, undo })
    timer.current = window.setTimeout(() => setToast(null), 7000)
  }
  return (
    <AppContext.Provider value={{ me, reloadMe, go, seed, toast: show }}>
      <div className="shell">
        <nav aria-label="Main">
          <a className="mark" href="#today"><Logo />Magpie</a>
          <div className="tabs">{VIEWS.map(([v, label]) => <a key={v} href={hashOf(v)} aria-current={v === view ? 'page' : undefined} onClick={() => setSeed(null)}>{label}</a>)}</div>
          <div className="who">
            <b>{me.brand.name || 'New workspace'}</b><span>{me.email}</span>
            {!host.preview && <button className="quiet" onClick={async () => { await api('POST', '/auth/logout', {}); setMe(null); setState('out') }}>Sign out</button>}
          </div>
        </nav>
        <main ref={main} tabIndex={-1}>
          {me.demo && <p className="sample">Sample data. {me.brand.name}, its competitors and every number here are made up.{host.preview && ' This preview runs in your browser, so changes reset when you reload.'}</p>}
          <Page key={view} />
        </main>
      </div>
      {toast && <div className="toast" role="status">{toast.message}{toast.undo && <button onClick={() => { toast.undo!(); setToast(null) }}>Undo</button>}</div>}
    </AppContext.Provider>
  )
}

export const mount = () => createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
if (!document.documentElement.dataset.preview) mount()
