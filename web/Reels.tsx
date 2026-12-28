import { useState } from 'react'
import { BREAKOUT, type ScoredReel } from '../src/core/reels.ts'
import { HOOK_LABEL } from '../src/core/types.ts'
import { api, host, send, useApi, type ReelsData } from './client.ts'
import { useWidth } from './charts.tsx'
import { day, pct, plural, short } from './format.ts'
import { angleName, Dialog, Dna, Empty, Field, Icon, Load, Panel, Seg, Swatch, useAction, useApp } from './ui.tsx'

type Key = 'competitor' | 'views' | 'lift' | 'engagement' | 'postedOn'
const HEADS: [Key, string][] = [['competitor', 'Brand'], ['views', 'Views'], ['lift', 'Against usual'], ['engagement', 'Engagement'], ['postedOn', 'Posted']]

/** Reels by date and by how far each beat its own brand's usual reach. The scale is a log one, as reach is. */
function LiftChart({ reels, onOpen }: { reels: ScoredReel[]; onOpen: (id: string) => void }) {
  const [ref, W] = useWidth(260)
  const pts = reels.filter((r) => r.lift)
  if (pts.length < 2) return <div ref={ref}><p>Once a brand has five reels with view counts, they are compared here.</p></div>
  const H = 270, L = 52, R = 18, T = 16, B = 30
  const t = pts.map((r) => Date.parse(r.postedOn)), t0 = Math.min(...t), t1 = Math.max(...t, t0 + 1)
  const top = Math.max(4, ...pts.map((r) => r.lift!)) * 1.6, low = Math.min(0.5, ...pts.map((r) => r.lift!)) / 1.2
  const x = (d: number) => L + 12 + ((d - t0) / (t1 - t0)) * (W - L - R - 24)
  const y = (v: number) => T + (Math.log(top / v) / Math.log(top / low)) * (H - T - B)
  const px = (r: ScoredReel) => Math.min(W - R - 60, Math.max(L + 60, x(Date.parse(r.postedOn))))
  // Best first; a label that would run into one already placed is left to the hover text.
  const best = [...pts].sort((a, b) => b.lift! - a.lift!).filter((r) => r.breakout)
    .reduce<ScoredReel[]>((kept, r) => (kept.some((k) => Math.abs(px(k) - px(r)) < 104 && Math.abs(y(k.lift!) - y(r.lift!)) < 34) ? kept : [...kept, r]), [])
  return (
    <div className="chart lift" ref={ref} style={{ height: H }}>
      <svg width={W} height={H} aria-hidden="true">
        <rect className="zone-good" x={L} y={T} width={W - L - R} height={y(BREAKOUT) - T} />
        {[0.5, 1, 3, 10].filter((v) => v >= low && v <= top).map((v) => <g key={v}><line className={v === 1 ? 'target' : 'rule'} x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text x={L - 10} y={y(v) + 4} textAnchor="end">{v === 1 ? 'Usual' : `${v}x`}</text></g>)}
        {[0, 0.5, 1].map((f) => <text key={f} x={x(t0 + (t1 - t0) * f)} y={H - 6} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>{day(new Date(t0 + (t1 - t0) * f).toISOString().slice(0, 10))}</text>)}
        {best.map((r) => <text key={r.id} className="point-label" x={px(r)} y={y(r.lift!) - 16} textAnchor="middle">{r.competitor}, {r.lift!.toFixed(1)}x</text>)}
      </svg>
      {pts.map((r) => <button key={r.id} className={`blip${r.breakout ? ' hot' : ''}`} style={{ left: x(Date.parse(r.postedOn)), top: y(r.lift!) }} onClick={() => onOpen(r.id)} aria-label={`${r.competitor}, ${short(r.views)} views, ${r.lift!.toFixed(1)} times usual: ${r.caption}`}><span className="pin-tip"><b>{r.caption || 'No caption'}</b>{r.competitor}, {short(r.views)} views, {r.lift!.toFixed(1)}x usual</span></button>)}
    </div>
  )
}

function ReelDialog({ r, onClose, onChange }: { r: ScoredReel; onClose: () => void; onChange: () => Promise<void> }) {
  const { me, go, toast } = useApp()
  const [note, setNote] = useState(r.note)
  const [script, setScript] = useState(r.transcript)
  const { busy, run, note: err } = useAction()
  const patch = (p: object) => run(async () => { await api('PATCH', `/reels/${r.id}`, p); await onChange() })
  return (
    <Dialog title={r.caption || 'Reel without a caption'} onClose={onClose} wide>
      <div className="split">
        <div>
          <dl className="facts">
            <div><dt>Views</dt><dd>{short(r.views)}</dd></div><div><dt>Against usual</dt><dd>{r.lift ? `${r.lift.toFixed(1)}x` : 'n/a'}</dd></div>
            <div><dt>Likes</dt><dd>{short(r.likes)}</dd></div><div><dt>Comments</dt><dd>{short(r.comments)}</dd></div>
          </dl>
          <p>{r.breakout ? `This reached ${r.lift!.toFixed(1)} times what ${r.competitor} usually gets, so the idea did more than the account's size.` : r.lift ? `This reached about what ${r.competitor} usually gets, so the audience explains it more than the idea.` : `${r.competitor} needs at least five reels with view counts before this one can be compared.`}</p>
          <dl><dt>Brand</dt><dd>{r.competitor}{r.handle && <small>@{r.handle}</small>}</dd><dt>Posted</dt><dd>{day(r.postedOn)}</dd><dt>Hook</dt><dd>{HOOK_LABEL[r.hook]}</dd><dt>Angle</dt><dd>{angleName(me.brand, r.angle)}</dd></dl>
          {r.permalink && <p><a href={r.permalink} target="_blank" rel="noreferrer">Open on Instagram</a></p>}
        </div>
        <div>
          <Field label="What is said" hint="Instagram does not share transcripts. Paste one here and the hook is read from the spoken words."><textarea id="reel-script" rows={7} maxLength={20000} value={script} onChange={(e) => setScript(e.target.value)} /></Field>
          {script !== r.transcript && <button disabled={busy} onClick={() => patch({ transcript: script })}>Save transcript</button>}
          <Field label="Your note"><textarea id="reel-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== r.note && patch({ note })} /></Field>
          <p className="row"><button className="primary" onClick={() => go('studio', { hook: r.hook, angle: r.angle })}>Turn this idea into an ad</button>
            <button disabled={busy} onClick={() => patch({ saved: !r.saved }).then(() => toast(r.saved ? 'Removed from saved.' : 'Reel saved.'))}>{r.saved ? 'Remove from saved' : 'Save this reel'}</button></p>
          {err}
        </div>
      </div>
    </Dialog>
  )
}

function Import({ onClose, onDone }: { onClose: () => void; onDone: (m: string) => void }) {
  const { busy, run, note } = useAction()
  const load = (file?: File) => file && run(async () => {
    const r = await api<{ added: number; updated: number; brands: number }>('POST', '/reels/import', { csv: await file.text() })
    onDone(`${plural(r.added, 'new reel')}, ${r.updated} updated, across ${plural(r.brands, 'brand')}.`)
    onClose()
  })
  return (
    <Dialog title="Import reels" onClose={onClose}>
      <p>Use a CSV from any reel scraper or your own sheet. It needs a brand name, an upload date, views, and a caption or link. Likes, comments, handle and transcript are used when they are there.</p>
      <p>Brands you do not track yet are added. Importing a reel again updates its counts.</p>
      <Field label="CSV file"><input id="reel-csv" type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => { void load(e.target.files?.[0]); e.target.value = '' }} /></Field>
      {busy && <p role="status">Reading the file</p>}{note}
    </Dialog>
  )
}

function Add({ data, onClose, onDone }: { data: ReelsData; onClose: () => void; onDone: () => void }) {
  const { me } = useApp()
  const [f, setF] = useState({ competitorId: data.competitors[0].id, permalink: '', postedOn: '', caption: '', transcript: '', views: '', likes: '', comments: '' })
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p })
  const n = (s: string) => (s === '' ? null : Number(s))
  const { busy, run, note } = useAction()
  return (
    <Dialog title="Add a reel" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { const { competitorId, ...r } = f; await api('POST', '/reels', { competitorId, reel: { ...r, permalink: r.permalink.trim() || null, views: n(r.views), likes: n(r.likes), comments: n(r.comments) } }); onDone(); onClose() }) }}>
        <div className="pair"><Field label="Competitor"><select id="r-comp" value={f.competitorId} onChange={(e) => set({ competitorId: e.target.value })}>{data.competitors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Posted on"><input id="r-date" type="date" required max={me.today} value={f.postedOn} onChange={(e) => set({ postedOn: e.target.value })} /></Field></div>
        <Field label="Link (optional)"><input id="r-link" type="url" value={f.permalink} onChange={(e) => set({ permalink: e.target.value })} /></Field>
        <Field label="Caption"><textarea id="r-cap" rows={2} value={f.caption} onChange={(e) => set({ caption: e.target.value })} /></Field>
        <Field label="What is said (optional)"><textarea id="r-script" rows={3} value={f.transcript} onChange={(e) => set({ transcript: e.target.value })} /></Field>
        <div className="pair three">{(['views', 'likes', 'comments'] as const).map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><input id={`r-${k}`} type="number" min={0} required={k === 'views'} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} /></Field>)}</div>
        {note}<button className="primary" disabled={busy}>Add reel</button>
      </form>
    </Dialog>
  )
}

export function Reels() {
  const { me, toast } = useApp()
  const { data, error, reload } = useApi<ReelsData>('/reels')
  const [who, setWho] = useState('all')
  const [show, setShow] = useState<'all' | 'breakout' | 'saved'>('all')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ key: Key; up: boolean }>({ key: 'lift', up: false })
  const [open, setOpen] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'import' | 'add' | null>(null)
  const { busy, run, note } = useAction()
  if (!data) return <Load error={error} retry={reload} />
  const hot = data.reels.filter((r) => r.breakout)
  const scope = data.reels.filter((r) => who === 'all' || r.competitorId === who)
  const rows = scope
    .filter((r) => (show === 'all' || (show === 'saved' ? r.saved : r.breakout)) && (!q || `${r.caption} ${r.transcript} ${r.competitor}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => {
      const x = a[sort.key], y = b[sort.key]
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1 // unknown counts stay last either way
      return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * (sort.up ? 1 : -1)
    })
  const current = data.reels.find((r) => r.id === open)
  return (
    <>
      <header className="page">
        <div><h1>{hot.length ? `${plural(hot.length, 'reel')} travelled at least ${BREAKOUT} times further than usual` : 'Competitor reels'}</h1><p>Each reel is compared with its own brand's median, so a small account's great idea is not buried under a big account's average one.</p></div>
        <p className="row"><button onClick={() => setDialog('import')}><Icon name="upload" />Import CSV</button>{data.competitors.length > 0 && <button className="primary" onClick={() => setDialog('add')}><Icon name="plus" />Add a reel</button>}</p>
      </header>
      {!data.reels.length ? <Empty title="No reels yet"><p>Import a CSV of competitors' reels, or add one by hand. With an Instagram business account connected, tracked brands' reels arrive each day.</p><button className="primary" onClick={() => setDialog('import')}>Import CSV</button></Empty> : <div className="board">
        <Panel title="Reach against each brand's usual" sub="The shaded area is three times or more" className="full"><LiftChart reels={scope} onOpen={setOpen} /></Panel>
        <section className="panel full flush" aria-label="Reels">
          <div className="filters">
            <Seg label="Show" value={show} onChange={setShow} options={[['all', 'All'], ['breakout', 'Breakouts'], ['saved', 'Saved']]} />
            <select aria-label="Brand" id="r-who" value={who} onChange={(e) => setWho(e.target.value)}><option value="all">All brands</option>{data.competitors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <input aria-label="Search captions and transcripts" id="r-q" type="search" placeholder="Search captions and transcripts" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="push" disabled={busy} onClick={() => run(async () => host.save('reels.csv', await (await send('GET', '/reels.csv')).blob()))}><Icon name="download" />Export CSV</button>
          </div>{note}
          <div className="scroll"><table className="data reels-table">
            <thead><tr>{HEADS.map(([k, label]) => <th key={k} aria-sort={sort.key === k ? (sort.up ? 'ascending' : 'descending') : 'none'}><button onClick={() => setSort({ key: k, up: sort.key === k ? !sort.up : k === 'competitor' })}>{label}<i aria-hidden="true">{sort.key === k ? (sort.up ? '↑' : '↓') : '↕'}</i></button></th>)}<th>Caption</th><th>What is said</th><th>Idea</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id} onClick={() => setOpen(r.id)}>
              <th scope="row"><span className="brand-cell"><Swatch name={r.competitor} palette={r.palette} /><span>{r.competitor}{r.handle && <small>@{r.handle}</small>}</span></span></th>
              <td><b>{short(r.views)}</b></td>
              <td>{r.lift === null ? <small>Too few</small> : <span className={`liftbar${r.breakout ? ' hot' : ''}`}><b>{r.lift.toFixed(1)}x</b><i><i style={{ width: `${Math.min(100, (r.lift / 8) * 100)}%` }} /></i></span>}</td>
              <td><span className="eng"><b>{pct(r.engagement, 1)}</b><small><Icon name="heart" />{short(r.likes)} <Icon name="comment" />{short(r.comments)}</small></span></td>
              <td>{day(r.postedOn)}</td>
              <td className="words"><button className="link" onClick={(e) => { e.stopPropagation(); setOpen(r.id) }}>{r.caption || 'No caption'}</button></td>
              <td className="words"><p>{r.transcript || 'Not added yet'}</p></td>
              <td><Dna hook={r.hook} angle={r.angle} brand={me.brand} /></td>
            </tr>)}</tbody></table></div>
          {!rows.length && <Empty title="No reels match"><p>Widen the filters or search for something else.</p></Empty>}
        </section>
      </div>}
      {current && <ReelDialog key={current.id} r={current} onClose={() => setOpen(null)} onChange={reload} />}
      {dialog === 'import' && <Import onClose={() => setDialog(null)} onDone={(m) => { void reload(); toast(m) }} />}
      {dialog === 'add' && <Add data={data} onClose={() => setDialog(null)} onDone={() => { void reload(); toast('Reel added.') }} />}
    </>
  )
}
