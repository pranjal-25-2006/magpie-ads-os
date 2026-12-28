import { useState } from 'react'
import type { Cell } from '../src/core/analysis.ts'
import { HOOKS, HOOK_LABEL } from '../src/core/types.ts'
import { useApi, type ResearchData } from './client.ts'
import { AdCard, AdDialog } from './Competitors.tsx'
import { money, plural } from './format.ts'
import { angleName, Empty, Load, useApp } from './ui.tsx'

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
  const current = all.find((a) => a.id === open)
  return (
    <>
      <header className="page"><div><h1>{data.gaps.length ? `${plural(data.gaps.length, 'idea')} rivals keep paying for that you have not tried` : 'No untested ideas right now'}</h1>
        <p>Each square is one hook on one angle. Darker means competitors have put more time and versions behind it.</p></div></header>
      <div className="research">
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
        {cell && <aside>
          <h2>{HOOK_LABEL[cell.hook]} on {angleName(me.brand, cell.angle).toLowerCase()}</h2>
          <p>{cell.brands.length ? `${cell.brands.join(', ')} ${cell.brands.length > 1 ? 'have' : 'has'} run this for 30 days or more.` : 'No competitor has run this for 30 days.'}{' '}
            {cell.ownAds ? `You have ${plural(cell.ownAds, 'ad')} on it at ${cell.ownCpa ? `${money(cell.ownCpa, me.brand.currency)} per purchase` : 'no purchases yet'}, against a target of ${money(me.brand.targetCpa, me.brand.currency)}.` : 'You have not run an ad on it in the last 60 days.'}</p>
          <button className="primary" onClick={() => go('studio', { hook: cell.hook, angle: cell.angle })}>{cell.ownAds ? 'Write another version' : 'Write this ad'}</button>
          <div className="grid two">{data.proven.filter((a) => cell.adIds.includes(a.id)).slice(0, 4).map((a) => <AdCard key={a.id} ad={a} onOpen={() => setOpen(a.id)} />)}</div>
        </aside>}
      </div>
      <section className="band"><h2>Saved ads</h2>
        {data.saved.length ? <div className="grid">{data.saved.map((a) => <div key={a.id}><AdCard ad={a} onOpen={() => setOpen(a.id)} />{a.note && <p className="note">{a.note}</p>}</div>)}</div> : <p>Save an ad from Competitors and it stays here with your note.</p>}
      </section>
      {current && <AdDialog ad={current} onClose={() => setOpen(null)} onChange={reload} />}
    </>
  )
}
