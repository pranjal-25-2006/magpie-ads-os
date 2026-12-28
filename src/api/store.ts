import { classify } from '../core/classify.ts'
import type { ImportedDay } from '../core/csv.ts'
import type { Brand, DayMetrics, Format, LibraryAd, OwnAd, Palette } from '../core/types.ts'
import type { ArchivedAd } from './meta.ts'
import { tx, type Db } from './db.ts'

export const uid = () => crypto.randomUUID()

export const EMPTY_BRAND: Brand = {
  name: '', product: '', price: 0, currency: 'INR', targetCpa: 0, offer: '', audiences: [], proofPoints: [], bannedWords: [],
  voice: '', angles: [], palette: { ground: '#f4b32c', ink: '#1f3d2b', accent: '#d9402a' }, productImage: '',
}

export interface Workspace { id: string; brand: Brand; demo: boolean }

export function workspaceOf(db: Db, userId: string): Workspace | undefined {
  const w = db.get<{ id: string; brand: string; demo: number }>('SELECT id, brand, demo FROM workspaces WHERE user_id = ?', userId)
  return w && { id: w.id, brand: { ...EMPTY_BRAND, ...JSON.parse(w.brand) }, demo: !!w.demo }
}

export interface Competitor { id: string; name: string; pageId: string | null; country: string; palette: Palette; syncedAt: string | null }

export const competitors = (db: Db, ws: string): Competitor[] =>
  db.all<{ id: string; name: string; page_id: string | null; country: string; palette: string; synced_at: string | null }>(
    'SELECT id, name, page_id, country, palette, synced_at FROM competitors WHERE ws = ? ORDER BY name', ws)
    .map((c) => ({ id: c.id, name: c.name, pageId: c.page_id, country: c.country, palette: JSON.parse(c.palette), syncedAt: c.synced_at }))

export const libraryAds = (db: Db, ws: string): LibraryAd[] =>
  db.all<Record<string, string | number | null>>(
    'SELECT l.*, c.name AS competitor, c.palette FROM library_ads l JOIN competitors c ON c.id = l.competitor_id WHERE l.ws = ?', ws)
    .map((r) => ({
      id: r.id, competitorId: r.competitor_id, competitor: r.competitor, palette: JSON.parse(r.palette as string),
      headline: r.headline, body: r.body, cta: r.cta, hook: r.hook, angle: r.angle, format: r.format,
      evidence: JSON.parse(r.evidence as string), startedOn: r.started_on, endedOn: r.ended_on, variants: r.variants,
      snapshotUrl: r.snapshot_url, saved: !!r.saved, note: r.note,
    }) as LibraryAd)

/** Inserts or refreshes ads for one competitor. Saved flags, notes and teardowns survive a refresh. */
export function upsertLibrary(db: Db, ws: string, brand: Brand, competitorId: string, ads: (ArchivedAd & { cta?: string })[]): { added: number; updated: number } {
  let added = 0
  tx(db, () => {
    for (const ad of ads) {
      const dna = classify(ad.headline, ad.body, brand.angles)
      const known = db.get('SELECT 1 FROM library_ads WHERE competitor_id = ? AND external_id = ?', competitorId, ad.externalId)
      if (!known) added++
      db.run(`INSERT INTO library_ads (id, ws, competitor_id, external_id, headline, body, cta, hook, angle, format, evidence, started_on, ended_on, variants, snapshot_url)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT (competitor_id, external_id) DO UPDATE SET headline = excluded.headline, body = excluded.body, hook = excluded.hook, angle = excluded.angle,
          evidence = excluded.evidence, ended_on = excluded.ended_on, variants = excluded.variants, snapshot_url = excluded.snapshot_url`,
        uid(), ws, competitorId, ad.externalId, ad.headline, ad.body, ad.cta ?? 'Learn more', dna.hook, dna.angle, ad.format,
        JSON.stringify(dna.evidence), ad.startedOn, ad.endedOn, ad.variants, ad.snapshotUrl)
    }
  })
  return { added, updated: ads.length - added }
}

export const ownAds = (db: Db, ws: string): OwnAd[] =>
  db.all<OwnAd & { dna_locked: number }>('SELECT id, name, campaign, headline, body, hook, angle, format, dna_locked FROM own_ads WHERE ws = ?', ws)
    .map(({ dna_locked, ...r }) => ({ ...r, dnaLocked: !!dna_locked }))

export function metricsByAd(db: Db, ws: string): Map<string, DayMetrics[]> {
  const rows = db.all<DayMetrics & { ad_id: string }>('SELECT m.* FROM metrics m JOIN own_ads o ON o.id = m.ad_id WHERE o.ws = ? ORDER BY m.date', ws)
  return Map.groupBy(rows, (r) => r.ad_id)
}

const guessFormat = (name: string, day: ImportedDay): Format =>
  /ugc|creator/i.test(name) ? 'ugc' : /carousel/i.test(name) ? 'carousel' : day.plays3s > 0 ? 'video' : 'image'

/** Re-importing a day replaces it, because Meta keeps revising recent days as late conversions arrive. */
export function upsertPerformance(db: Db, ws: string, brand: Brand, days: ImportedDay[]): { ads: number; days: number } {
  const byAd = Map.groupBy(days, (d) => d.adId)
  tx(db, () => {
    for (const [externalId, rows] of byAd) {
      const r = rows.find((x) => x.body || x.headline) ?? rows[0]
      const video = rows.find((x) => x.plays3s > 0) ?? r
      // Without ad copy, the ad name is the only text there is to classify.
      const dna = classify(r.headline || r.adName, r.body, brand.angles)
      db.run(`INSERT INTO own_ads (id, ws, external_id, name, campaign, headline, body, hook, angle, format) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT (ws, external_id) DO UPDATE SET name = excluded.name, campaign = excluded.campaign,
          headline = CASE WHEN excluded.headline <> '' THEN excluded.headline ELSE headline END,
          body = CASE WHEN excluded.body <> '' THEN excluded.body ELSE body END,
          hook = CASE WHEN dna_locked OR (excluded.body = '' AND body <> '') THEN hook ELSE excluded.hook END,
          angle = CASE WHEN dna_locked OR (excluded.body = '' AND body <> '') THEN angle ELSE excluded.angle END`,
        uid(), ws, externalId, r.adName, r.campaign, r.headline, r.body, dna.hook, dna.angle, guessFormat(r.adName, video))
      const id = db.get<{ id: string }>('SELECT id FROM own_ads WHERE ws = ? AND external_id = ?', ws, externalId)!.id
      for (const d of rows)
        db.run('INSERT OR REPLACE INTO metrics VALUES (?,?,?,?,?,?,?,?,?,?)', id, d.date, d.spend, d.impressions, d.reach, d.clicks, d.purchases, d.revenue, d.plays3s, d.thruplays)
    }
  })
  return { ads: byAd.size, days: days.length }
}

/** Angles are the brand's own list, so changing it means reading every ad again. */
export function reclassify(db: Db, ws: string, brand: Brand): void {
  tx(db, () => {
    for (const a of db.all<{ id: string; headline: string; body: string }>('SELECT id, headline, body FROM library_ads WHERE ws = ?', ws)) {
      const d = classify(a.headline, a.body, brand.angles)
      db.run('UPDATE library_ads SET hook = ?, angle = ?, evidence = ? WHERE id = ?', d.hook, d.angle, JSON.stringify(d.evidence), a.id)
    }
    for (const a of db.all<{ id: string; name: string; headline: string; body: string }>('SELECT id, name, headline, body FROM own_ads WHERE ws = ? AND dna_locked = 0', ws)) {
      const d = classify(a.headline || a.name, a.body, brand.angles)
      db.run('UPDATE own_ads SET hook = ?, angle = ? WHERE id = ?', d.hook, d.angle, a.id)
    }
  })
}
