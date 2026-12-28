import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, ApiError, host, type Me } from './client.ts'
import { Competitors } from './Competitors.tsx'
import { Performance } from './Performance.tsx'
import { Reels } from './Reels.tsx'
import { Research } from './Research.tsx'
import { Settings } from './Settings.tsx'
import { SignIn } from './SignIn.tsx'
import { Studio } from './Studio.tsx'
import { Today } from './Today.tsx'
import { AppContext, Dialog, Icon, Load, Swatch, type Seed, type View } from './ui.tsx'
import './style.css'

const VIEWS: [View, string, () => React.JSX.Element][] = [
  ['today', 'Dashboard', Today], ['performance', 'Performance', Performance], ['competitors', 'Competitors', Competitors],
  ['reels', 'Reels', Reels], ['research', 'Research', Research], ['studio', 'Studio', Studio], ['settings', 'Settings', Settings],
]
// "settings" is a reserved hash on some hosts, so the address uses "setup".
const hashOf = (v: View) => (v === 'settings' ? '#setup' : `#${v}`)
const viewNow = (): View => VIEWS.find(([v]) => hashOf(v) === location.hash)?.[0] ?? 'today'

export const Logo = () => (
  <svg className="logo" viewBox="0 0 40 28" aria-hidden="true"><path className="bird" d="M2 22C8 9 16 3 25 3l13 6-9 3c0 9-6 13-14 13z" /><path className="wing" d="M9 21c8-2 13-6 16-12-10 0-14 4-16 12z" /><circle cx="28" cy="7" r="1.4" fill="#fff" /></svg>
)

const GUIDE: [View, string, string][] = [
  ['competitors', 'Watch rivals', 'Collects competitors\' ads and reels. An ad kept live for a month is probably paying for itself.'],
  ['research', 'Find the gaps', 'Sorts every ad by its hook and its selling angle, then marks what rivals keep running and you have never tried.'],
  ['studio', 'Make the ad', 'Writes and draws new ads for that gap. A number you have not entered as a fact blocks approval.'],
  ['performance', 'Judge it fairly', 'Reads your results. It says scale or cut only when the evidence is clear, and warns when an ad is wearing out.'],
  ['today', 'Decide', 'The dashboard turns all of it into a short list of what to do next, biggest budgets first.'],
]
const Guide = ({ onClose, go }: { onClose: () => void; go: (v: View) => void }) => (
  <Dialog title="How Magpie works" onClose={onClose} wide>
    <ol className="guide">{GUIDE.map(([v, title, text]) => <li key={v}><button onClick={() => { onClose(); go(v) }}><Icon name={v} /><b>{title}</b><span>{text}</span></button></li>)}</ol>
    <dl><dt>Hook</dt><dd>How an ad opens, such as a question or a customer's story.</dd><dt>Angle</dt><dd>The reason to buy, such as saving money or saving time.</dd><dt>Cost per purchase</dt><dd>What you spent on ads for each sale. Your target is set in Settings.</dd></dl>
  </Dialog>
)

type Theme = 'light' | 'dark'
const themeNow = (): Theme => (document.documentElement.dataset.theme as Theme | undefined) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
try { const t = localStorage.getItem('magpie-theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t } catch { /* storage can be blocked; the system theme is used */ }

function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [state, setState] = useState<'loading' | 'out' | 'in' | 'error'>('loading')
  const [error, setError] = useState('')
  const [view, setView] = useState(viewNow)
  const [seed, setSeed] = useState<Seed | null>(null)
  const [toast, setToast] = useState<{ message: string; undo?: () => void } | null>(null)
  const [guide, setGuide] = useState(false)
  const [theme, setTheme] = useState(themeNow)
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
  const flip = () => {
    const t = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = t
    setTheme(t)
    try { localStorage.setItem('magpie-theme', t) } catch { /* the choice then lasts until reload */ }
  }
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
          <div className="tabs">{VIEWS.map(([v, label]) => <a key={v} href={hashOf(v)} aria-current={v === view ? 'page' : undefined} onClick={() => setSeed(null)}><Icon name={v} />{label}</a>)}</div>
          <div className="who">
            <button onClick={() => setGuide(true)}><Icon name="help" /><span>How it works</span></button>
            <button onClick={flip}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /><span>{theme === 'dark' ? 'Light' : 'Dark'} theme</span></button>
            {!host.preview && <button onClick={async () => { await api('POST', '/auth/logout', {}); setMe(null); setState('out') }}><Icon name="out" /><span>Sign out</span></button>}
            <p><Swatch name={me.brand.name || '?'} palette={me.brand.palette} /><span><b>{me.brand.name || 'New workspace'}</b>{me.email}</span></p>
          </div>
        </nav>
        <main ref={main} tabIndex={-1}>
          {me.demo && <p className="sample">Sample data. {me.brand.name}, its competitors and every number here are made up.{host.preview && ' This preview runs in your browser, so changes reset when you reload.'}</p>}
          <Page key={view} />
        </main>
      </div>
      {guide && <Guide onClose={() => setGuide(false)} go={go} />}
      {toast && <div className="toast" role="status">{toast.message}{toast.undo && <button onClick={() => { toast.undo!(); setToast(null) }}>Undo</button>}</div>}
    </AppContext.Provider>
  )
}

export const mount = () => createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
if (!document.documentElement.dataset.preview) mount()
