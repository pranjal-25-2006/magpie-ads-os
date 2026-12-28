import { useEffect, useState } from 'react'
import { renderCreative } from '../src/core/creative.ts'
import type { Template } from '../src/core/types.ts'
import { api } from './client.ts'
import { Logo } from './main.tsx'
import { Field, useAction } from './ui.tsx'

const WALL: [Template, string, string, string, string][] = [
  ['hero', 'Hot lunch at your desk', '#f4b32c', '#1f3d2b', '#d9402a'], ['note', 'Done waiting for the microwave?', '#2c6fd1', '#0f2347', '#ffd447'],
  ['proof', 'Heats in 30 minutes', '#f29bb0', '#5a1230', '#d9402a'], ['split', 'Finally, home food at work', '#4a9a72', '#0f2d20', '#ffe07a'],
  ['offer', 'Free insulated bag', '#f4b32c', '#1f3d2b', '#d9402a'], ['hero', 'Pack it. Plug it in. Eat.', '#ef7a45', '#33160b', '#2b2b6e'],
]

export function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { busy, run, note } = useAction()
  const [accounts, setAccounts] = useState<boolean | null>(null)
  useEffect(() => { api<{ demo_only?: boolean }>('GET', '/health').then((h) => setAccounts(!h.demo_only), () => setAccounts(true)) }, [])
  const enter = (path: string, body: object) => run(async () => { await api('POST', path, body); await onDone() })
  return (
    <div className="signin">
      <section>
        <p className="mark"><Logo />Magpie</p>
        <h1>See which ads your rivals keep paying for. Then make a better one.</h1>
        <p className="lede">Competitor ads and reels, your own results, and an ad studio, in one place.</p>
        <button className="primary big" disabled={busy} onClick={() => enter('/auth/demo', {})}>{busy && !accounts ? 'Making your copy' : 'Open the demo workspace'}</button>
        {accounts === false && <><p className="lede">You get your own private copy, with no sign-up. The brand, its rivals and every number are made up. The copy is deleted a day later.</p>{note}</>}
        {accounts && <form onSubmit={(e) => { e.preventDefault(); void enter(`/auth/${mode}`, { email, password }) }}>
          <h2>{mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
          <Field label="Email"><input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Password" hint={mode === 'signup' ? 'At least 10 characters' : undefined}><input id="password" type="password" required minLength={mode === 'signup' ? 10 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          {note}
          <button disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create account'}</button>
          <button type="button" className="quiet" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? 'Create an account instead' : 'I already have an account'}</button>
        </form>}
      </section>
      <div className="wall" aria-hidden="true">
        {WALL.map(([template, headline, ground, ink, accent], i) => <div key={i} className="creative" dangerouslySetInnerHTML={{ __html: renderCreative({ template, headline, cta: 'Shop now', points: [], brand: 'Garam', palette: { ground, ink, accent } }, '4:5', `w${i}`) }} />)}
      </div>
    </div>
  )
}
