import { addDays, daysBetween } from './dates.ts'
import { cpaInterval, proportionZ, ratio, type Interval } from './stats.ts'
import { HOOKS, HOOK_LABEL, type Angle, type Brand, type DayMetrics, type Hook, type LibraryAd, type OwnAd, type Palette } from './types.ts'

// ---------- Competitor ads ----------

export const PROVEN_DAYS = 30

export const daysRunning = (ad: Pick<LibraryAd, 'startedOn' | 'endedOn'>, today: string) =>
  Math.max(1, daysBetween(ad.startedOn, ad.endedOn ?? today) + 1)

/**
 * 0-100. Competitor results are never public, so this reads what they keep paying for:
 * up to 70 points for time in market (full at 90 days) and 30 for the number of versions running.
 */
export function strength(ad: Pick<LibraryAd, 'startedOn' | 'endedOn' | 'variants'>, today: string): number {
  const time = Math.min(daysRunning(ad, today), 90) / 90
  const versions = Math.min(ad.variants - 1, 6) / 6
  return Math.round(time * 70 + versions * 30)
}

export type ScoredLibraryAd = LibraryAd & { days: number; strength: number; active: boolean; proven: boolean }

export function scoreLibrary(ads: LibraryAd[], today: string): ScoredLibraryAd[] {
  return ads
    .map((ad) => {
      const days = daysRunning(ad, today)
      return { ...ad, days, strength: strength(ad, today), active: !ad.endedOn || ad.endedOn >= today, proven: days >= PROVEN_DAYS }
    })
    .sort((a, b) => b.strength - a.strength)
}

export interface Changes { started: ScoredLibraryAd[]; stopped: ScoredLibraryAd[] }

export function recentChanges(ads: ScoredLibraryAd[], today: string, window = 7): Changes {
  const since = addDays(today, -window)
  return {
    started: ads.filter((a) => a.active && a.startedOn > since),
    stopped: ads.filter((a) => !a.active && a.endedOn! > since),
  }
}

export interface RivalTrend { id: string; name: string; palette: Palette; live: number; proven: number; started: number; weeks: number[] }

/** How many ads each competitor had live at the end of each of the last weeks, oldest first. */
export function rivalTrend(ads: ScoredLibraryAd[], rivals: { id: string; name: string; palette: Palette }[], today: string, weeks = 13): RivalTrend[] {
  return rivals.map(({ id, name, palette }) => {
    const mine = ads.filter((a) => a.competitorId === id)
    const liveOn = (d: string) => mine.filter((a) => a.startedOn <= d && (!a.endedOn || a.endedOn >= d)).length
    return {
      id, name, palette, live: liveOn(today), proven: mine.filter((a) => a.active && a.proven).length,
      started: mine.filter((a) => a.startedOn > addDays(today, -30)).length,
      weeks: Array.from({ length: weeks }, (_, i) => liveOn(addDays(today, -7 * (weeks - 1 - i)))),
    }
  }).sort((a, b) => b.live - a.live || b.proven - a.proven)
}

// ---------- Own performance ----------

export type Verdict = 'scale' | 'keep' | 'cut' | 'learning'

export interface Totals extends Omit<DayMetrics, 'date'> {
  cpa: Interval & { value: number | null }
  ctr: number | null
  cvr: number | null
  roas: number | null
  hookRate: number | null
  holdRate: number | null
}

export function total(days: DayMetrics[]): Totals {
  const t = { spend: 0, impressions: 0, reach: 0, clicks: 0, purchases: 0, revenue: 0, plays3s: 0, thruplays: 0 }
  for (const d of days) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += d[k]
  return {
    ...t,
    cpa: cpaInterval(t.spend, t.purchases),
    ctr: ratio(t.clicks, t.impressions),
    cvr: ratio(t.purchases, t.clicks),
    roas: ratio(t.revenue, t.spend),
    hookRate: t.plays3s ? ratio(t.plays3s, t.impressions) : null,
    holdRate: t.plays3s ? ratio(t.thruplays, t.plays3s) : null,
  }
}

/**
 * An ad is called only when its whole 90% CPA interval sits on one side of the target.
 * Below two target CPAs of spend it has not had a fair chance to convert.
 */
export function verdict(t: Totals, targetCpa: number): { verdict: Verdict; reason: string } {
  if (t.spend < targetCpa * 2) return { verdict: 'learning', reason: 'Has spent less than twice your target cost per purchase, so it is too early to judge.' }
  if (t.cpa.high < targetCpa) return { verdict: 'scale', reason: 'Even the high end of its likely cost per purchase beats your target.' }
  if (t.cpa.low > targetCpa) return { verdict: 'cut', reason: 'Even the low end of its likely cost per purchase misses your target.' }
  return { verdict: 'keep', reason: 'Its likely cost per purchase still includes your target, so more spend will settle it.' }
}

export interface Fatigue { drop: number; from: number; to: number }

/** Compares click rate in the last 7 days with the ad's first 7 delivering days; reports only large, significant drops. */
export function fatigue(days: DayMetrics[]): Fatigue | null {
  const live = days.filter((d) => d.impressions > 0).sort((a, b) => a.date.localeCompare(b.date))
  if (live.length < 14) return null
  const first = total(live.slice(0, 7))
  const last = total(live.slice(-7))
  if (!first.ctr || last.ctr === null) return null
  const drop = 1 - last.ctr / first.ctr
  const z = proportionZ(first.clicks, first.impressions, last.clicks, last.impressions)
  return drop >= 0.2 && z > 2.58 ? { drop, from: first.ctr, to: last.ctr } : null
}

export interface AdReport extends OwnAd {
  totals: Totals
  verdict: Verdict
  reason: string
  fatigue: Fatigue | null
  live: boolean
}

export function reportAds(ads: OwnAd[], metrics: Map<string, DayMetrics[]>, brand: Brand, since: string, today: string): AdReport[] {
  return ads
    .map((ad) => {
      const all = metrics.get(ad.id) ?? []
      const totals = total(all.filter((d) => d.date > since && d.date <= today))
      const live = all.some((d) => d.date > addDays(today, -3) && d.impressions > 0)
      return { ...ad, totals, ...verdict(totals, brand.targetCpa), fatigue: live ? fatigue(all) : null, live }
    })
    .filter((a) => a.totals.impressions > 0)
    .sort((a, b) => b.totals.spend - a.totals.spend)
}

export interface ElementRow { key: string; ads: number; totals: Totals; verdict: Verdict }

export function breakdown(reports: AdReport[], by: 'hook' | 'angle' | 'format', targetCpa: number): ElementRow[] {
  const groups = Map.groupBy(reports, (r) => r[by] as string)
  return [...groups].map(([key, ads]) => {
    // Totals rows carry every DayMetrics count, so they can be pooled like days.
    const totals = total(ads.map((a) => ({ ...a.totals, date: '' })))
    return { key, ads: ads.length, totals, verdict: verdict(totals, targetCpa).verdict }
  }).sort((a, b) => (a.totals.cpa.value ?? Infinity) - (b.totals.cpa.value ?? Infinity))
}

// ---------- Research: where competitors win and you have not tested ----------

export type CellState = 'gap' | 'winning' | 'losing' | 'testing' | 'quiet'

export interface Cell {
  hook: Hook
  angle: string
  /** summed strength of competitor ads that ran 30 days or more */
  demand: number
  brands: string[]
  adIds: string[]
  ownAds: number
  ownCpa: number | null
  state: CellState
}

export const GAP_DEMAND = 60

export function gapMap(library: ScoredLibraryAd[], reports: AdReport[], angles: Angle[], targetCpa: number): Cell[] {
  return HOOKS.flatMap((hook) => angles.map((angle): Cell => {
    const theirs = library.filter((a) => a.hook === hook && a.angle === angle.id && a.proven)
    const ours = reports.filter((a) => a.hook === hook && a.angle === angle.id)
    const demand = theirs.reduce((s, a) => s + a.strength, 0)
    const t = total(ours.map((a) => ({ ...a.totals, date: '' })))
    const v = ours.length ? verdict(t, targetCpa).verdict : null
    const state: CellState =
      v === 'scale' ? 'winning' : v === 'cut' ? 'losing' : v ? 'testing' : demand >= GAP_DEMAND ? 'gap' : 'quiet'
    return {
      hook, angle: angle.id, demand, brands: [...new Set(theirs.map((a) => a.competitor))],
      adIds: theirs.map((a) => a.id), ownAds: ours.length, ownCpa: t.cpa.value, state,
    }
  }))
}

export const topGaps = (cells: Cell[], n = 5) =>
  cells.filter((c) => c.state === 'gap').sort((a, b) => b.brands.length - a.brands.length || b.demand - a.demand).slice(0, n)

// ---------- What to do today ----------

export interface Action {
  key: string
  kind: 'scale' | 'cut' | 'refresh' | 'test'
  title: string
  why: string
  adId?: string
  hook?: Hook
  angle?: string
  /** money involved per day, used to order the list */
  weight: number
}

export function nextActions(reports: AdReport[], cells: Cell[], brand: Brand, windowDays: number): Action[] {
  const actions: Action[] = []
  const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: brand.currency, maximumFractionDigits: 0 }).format(n)
  const cost = ({ cpa, spend }: Totals) => cpa.value === null
    ? `Spent ${money(spend)} without a sale. Your target is ${money(brand.targetCpa)} each.`
    : `${money(cpa.value)} per purchase, likely between ${money(cpa.low)} and ${money(cpa.high)}. Your target is ${money(brand.targetCpa)}.`
  const angleName = (id: string) => brand.angles.find((a) => a.id === id)?.name ?? id
  for (const r of reports.filter((x) => x.live)) {
    const weight = r.totals.spend / windowDays
    if (r.verdict === 'cut')
      actions.push({ key: `cut:${r.id}`, kind: 'cut', title: `Cut ${r.name}`, why: cost(r.totals), adId: r.id, weight: weight * 2 })
    else if (r.fatigue)
      actions.push({
        key: `refresh:${r.id}`, kind: 'refresh', title: `Refresh ${r.name}`, adId: r.id, hook: r.hook, angle: r.angle, weight,
        why: `Click rate fell ${Math.round(r.fatigue.drop * 100)}% since launch, from ${(r.fatigue.from * 100).toFixed(2)}% to ${(r.fatigue.to * 100).toFixed(2)}%.`,
      })
    else if (r.verdict === 'scale')
      actions.push({ key: `scale:${r.id}`, kind: 'scale', title: `Scale ${r.name}`, why: cost(r.totals), adId: r.id, weight })
  }
  actions.sort((a, b) => b.weight - a.weight)
  for (const g of topGaps(cells, 2))
    actions.push({
      key: `test:${g.hook}:${g.angle}`, kind: 'test', hook: g.hook, angle: g.angle, weight: 0,
      title: `Test ${HOOK_LABEL[g.hook].toLowerCase()} on "${angleName(g.angle)}"`,
      why: `${g.brands.join(' and ')} ${g.brands.length > 1 ? 'have' : 'has'} kept this running for a month or more. You have no ad on it.`,
    })
  return actions
}
