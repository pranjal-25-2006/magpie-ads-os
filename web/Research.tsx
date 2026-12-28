import { useState } from 'react'
import type { Cell } from '../src/core/analysis.ts'
import { HOOKS, HOOK_LABEL } from '../src/core/types.ts'
import { useApi, type ResearchData } from './client.ts'
import { AdCard, AdDialog } from './Competitors.tsx'
import { money, plural } from './format.ts'
import { angleName, Empty, Load, Panel, Swatch, useApp } from './ui.tsx'

const OURS: Record<Cell['state'], string> = { gap: 'Not tested', winning: 'We win here', losing: 'We lose here', testing: 'We are testing', quiet: '' }

export function Research() {
  const { me, go } = useApp()
  const { data, error, reload } = useApi<ResearchData>('/research')
  const [pick, setPick] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  if (!data) return <Load error={error} retry={reload} />
  const { angles } = me.brand
  if (!angles.length) return <Empty title="Add your selling angles first"><p>Research compares competitors on the reasons people buy from you. List those in Settings.</p><button className="primary" onClick={() => go('settings')}>Open settings</button></Empty>

  const key = (c: Cell) => `${c.hook}:${c.angle}`
  const cell = data.cells.find((c) => key(c) === (pick ?? (data.gaps[0] && key(data.gaps[0]))))
  const max = Math.max(1, ...data.cells.map((c) => c.demand))
  const shade = (d: number) => (d === 0 ? 0 : 1 + Math.min(3, Math.floor((d / max) * 4)))
  const all = [...data.proven, ...data.saved]
  const share = HOOKS.map((h) => {
    const of = (xs: Cell[], get: (c: Cell) => number) => { const sum = xs.reduce((s, c) => s + get(c), 0); return sum ? xs.filter((c) => c.hook === h).reduce((s, c) => s + get(c), 0) / sum : 0 }
    return { h, rivals: of(data.cells, (c) => c.demand), ours: of(data.cells, (c) => c.ownAds) }
  }).sort((a, b) => b.rivals - a.rivals)
  const widest = Math.max(0.01, ...share.flatMap((s) => [s.rivals, s.ours]))
  const current = all.find((a) => a.id === open)
  return (
    <>
      <header className="page"><div><h1>{data.gaps.length ? `${plural(data.gaps.length, 'idea')} rivals keep paying for that you have not tried` : 'No untested ideas right now'}</h1>
        <p>Each square is one hook on one angle. A stronger blue means competitors have put more time and versions behind it.</p></div></header>
      <div className="board">
        <Panel title="Hooks against angles" sub="Pick a square to see the ads behind it" className="two-thirds">
        <div className="scroll">
          <table className="heat">
            <thead><tr><th scope="col">Hook</th>{angles.map((a) => <th scope="col" key={a.id}>{a.name}</th>)}</tr></thead>
            <tbody>{HOOKS.map((h) => <tr key={h}><th scope="row">{HOOK_LABEL[h]}</th>{angles.map((a) => {
              const c = data.cells.find((x) => x.hook === h && x.angle === a.id)!
              const empty = !c.demand && !c.ownAds
              return <td key={a.id}><button className={`s${shade(c.demand)} ${c.state}`} disabled={empty} aria-pressed={c === cell} onClick={() => setPick(key(c))}
                aria-label={`${HOOK_LABEL[h]} on ${a.name}: ${c.brands.length ? plural(c.brands.length, 'competitor') : 'no competitor'}. ${OURS[c.state] || 'No ads of ours'}.`}>
                {!empty && <><b>{c.brands.length ? plural(c.brands.length, 'rival') : 'Only us'}</b><span>{OURS[c.state]}</span></>}</button></td>
            })}</tr>)}</tbody>
          </table>
        </div>
        <p className="legend"><span className="ramp">Less<i className="s1" /><i className="s2" /><i className="s3" /><i className="s4" />More rival effort</span></p>
        </Panel>
        {cell && <aside className="panel third pick" aria-live="polite">
          <h2>{HOOK_LABEL[cell.hook]} on {angleName(me.brand, cell.angle).toLowerCase()}</h2>
          <p>{cell.brands.length ? `${cell.brands.join(', ')} ${cell.brands.length > 1 ? 'have' : 'has'} run this for 30 days or more.` : 'No competitor has run this for 30 days.'}{' '}
            {cell.ownAds ? `You have ${plural(cell.ownAds, 'ad')} on it at ${cell.ownCpa ? `${money(cell.ownCpa, me.brand.currency)} per purchase` : 'no purchases yet'}, against a target of ${money(me.brand.targetCpa, me.brand.currency)}.` : 'You have not run an ad on it in the last 60 days.'}</p>
          <button className="primary" onClick={() => go('studio', { hook: cell.hook, angle: cell.angle })}>{cell.ownAds ? 'Write another version' : 'Write this ad'}</button>
          <div className="grid two">{data.proven.filter((a) => cell.adIds.includes(a.id)).slice(0, 4).map((a) => <AdCard key={a.id} ad={a} onOpen={() => setOpen(a.id)} />)}</div>
        </aside>}
        <Panel title="Best untested ideas" sub="Ranked by how many rivals back them" className="half">
          {data.gaps.length ? <ol className="gaps">{data.gaps.map((g) => <li key={key(g)}><button aria-pressed={g === cell} onClick={() => setPick(key(g))}><span className="stack">{g.brands.map((b) => <Swatch key={b} name={b} palette={data.proven.find((a) => a.competitor === b)!.palette} />)}</span><span><b>{HOOK_LABEL[g.hook]} on {angleName(me.brand, g.angle).toLowerCase()}</b><small>{g.brands.join(', ')}</small></span></button><button className="quiet" onClick={() => go('studio', { hook: g.hook, angle: g.angle })}>Write it</button></li>)}</ol> : <p>You have tried everything your rivals keep running.</p>}
        </Panel>
        <Panel title="How the mix differs" sub="Share of rivals' long-running effort, and share of your ads, by hook" className="half">
          <ul className="mix">{share.map((s) => <li key={s.h}><span>{HOOK_LABEL[s.h]}</span><div><i className="k-rivals" style={{ width: `${(s.rivals / widest) * 82}%` }} /><small>{Math.round(s.rivals * 100)}%</small></div><div><i className="k-now" style={{ width: `${(s.ours / widest) * 82}%` }} /><small>{Math.round(s.ours * 100)}%</small></div></li>)}</ul>
          <p className="legend"><span><i className="k-rivals" />Rivals</span><span><i className="k-now" />You</span></p>
        </Panel>
      <section className="panel full"><header><h2>Saved ads</h2></header>
        {data.saved.length ? <div className="grid">{data.saved.map((a) => <div key={a.id}><AdCard ad={a} onOpen={() => setOpen(a.id)} />{a.note && <p className="note">{a.note}</p>}</div>)}</div> : <p>Save an ad from Competitors and it stays here with your note.</p>}
      </section>
      </div>
      {current && <AdDialog ad={current} onClose={() => setOpen(null)} onChange={reload} />}
    </>
  )
}
