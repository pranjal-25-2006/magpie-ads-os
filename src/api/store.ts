import { classify } from '../core/classify.ts'
import type { ImportedDay } from '../core/csv.ts'
import type { Brand, DayMetrics, Format, LibraryAd, OwnAd, Palette } from '../core/types.ts'
import type { Reel, ReelInput } from '../core/reels.ts'
import type { Db, Queries } from './db.ts'
import type { ArchivedAd } from './meta.ts'

export const uid = () => crypto.randomUUID()

export const EMPTY_BRAND: Brand = {
  name: '', product: '', price: 0, currency: 'INR', targetCpa: 0, offer: '', audiences: [], proofPoints: [], bannedWords: [],
  voice: '', angles: [], palette: { ground: '#f4b32c', ink: '#1f3d2b', accent: '#d9402a' }, productImage: '',
}

export interface Workspace { id: string; brand: Brand; demo: boolean }

export async function workspaceOf(db: Queries, userId: string): Promise<Workspace | undefined> {
  const w = await db.get<Workspace>('SELECT id, brand, demo FROM workspaces WHERE user_id = $1', userId)
  return w && { ...w, brand: { ...EMPTY_BRAND, ...w.brand } }
}

export interface Competitor { id: string; name: string; pageId: string | null; handle: string | null; country: string; palette: Palette; syncedAt: string | null }

export const competitors = (db: Queries, ws: string) =>
  db.all<Competitor>('SELECT id, name, page_id AS "pageId", handle, country, palette, synced_at AS "syncedAt" FROM competitors WHERE ws = $1 ORDER BY name', ws)

export const libraryAds = (db: Queries, ws: string) =>
  db.all<LibraryAd>(`SELECT l.id, l.competitor_id AS "competitorId", c.name AS competitor, c.palette, l.headline, l.body, l.cta, l.hook, l.angle, l.format, l.evidence,
    l.started_on AS "startedOn", l.ended_on AS "endedOn", l.variants, l.snapshot_url AS "snapshotUrl", l.saved, l.note
    FROM library_ads l JOIN competitors c ON c.id = l.competitor_id WHERE l.ws = $1`, ws)

// Rows are written in one statement each time: against a hosted database, a round trip per row would take minutes.

/** Inserts or refreshes ads for one competitor. Saved flags, notes and teardowns survive a refresh. */
export async function upsertLibrary(db: Queries, ws: string, brand: Brand, competitorId: string, ads: (ArchivedAd & { cta?: string })[]): Promise<{ added: number; updated: number }> {
  // Postgres refuses to update one row twice in a statement, so keep the last copy of a repeated ad.
  const unique = [...new Map(ads.map((a) => [a.externalId, a])).values()]
  const rows = unique.map((ad) => {
    const dna = classify(ad.headline, ad.body, brand.angles)
    return {
      id: uid(), external_id: ad.externalId, headline: ad.headline, body: ad.body, cta: ad.cta ?? 'Learn more', hook: dna.hook, angle: dna.angle, format: ad.format,
      evidence: dna.evidence, started_on: ad.startedOn, ended_on: ad.endedOn, variants: ad.variants, snapshot_url: ad.snapshotUrl,
    }
  })
  const out = await db.all<{ added: boolean }>(`INSERT INTO library_ads (id, ws, competitor_id, external_id, headline, body, cta, hook, angle, format, evidence, started_on, ended_on, variants, snapshot_url)
    SELECT x.id, $1, $2, x.external_id, x.headline, x.body, x.cta, x.hook, x.angle, x.format, x.evidence, x.started_on, x.ended_on, x.variants, x.snapshot_url
    FROM jsonb_to_recordset($3::jsonb) AS x(id uuid, external_id text, headline text, body text, cta text, hook text, angle text, format text, evidence jsonb, started_on date, ended_on date, variants integer, snapshot_url text)
    ON CONFLICT (competitor_id, external_id) DO UPDATE SET headline = excluded.headline, body = excluded.body, hook = excluded.hook, angle = excluded.angle,
      evidence = excluded.evidence, ended_on = excluded.ended_on, variants = excluded.variants, snapshot_url = excluded.snapshot_url
    RETURNING xmax = 0 AS added`, ws, competitorId, JSON.stringify(rows))
  const added = out.filter((r) => r.added).length
  return { added, updated: out.length - added }
}

const readReel = (caption: string, transcript: string, brand: Brand) => {
  // The spoken words carry the hook. The caption often only carries hashtags.
  const { hook, angle } = classify('', `${transcript}\n${caption}`.trim(), brand.angles)
  return { hook, angle }
}

export const reels = (db: Queries, ws: string) =>
  db.all<Reel>(`SELECT r.id, r.competitor_id AS "competitorId", c.name AS competitor, c.handle, c.palette, r.external_id AS "externalId", r.permalink, r.posted_on AS "postedOn",
    r.caption, r.transcript, r.views, r.likes, r.comments, r.hook, r.angle, r.saved, r.note FROM reels r JOIN competitors c ON c.id = r.competitor_id WHERE r.ws = $1`, ws)

/** Inserts or refreshes reels. Counts move on, while a transcript, note or saved flag is never wiped by a source that lacks it. */
export async function upsertReels(db: Queries, ws: string, brand: Brand, competitorId: string, input: ReelInput[]): Promise<{ added: number; updated: number }> {
  const rows = [...new Map(input.map((r) => [r.externalId, r])).values()].map((r) => ({
    id: uid(), external_id: r.externalId, permalink: r.permalink, posted_on: r.postedOn, caption: r.caption, transcript: r.transcript,
    views: r.views, likes: r.likes, comments: r.comments, ...readReel(r.caption, r.transcript, brand),
  }))
  const out = await db.all<{ added: boolean }>(`INSERT INTO reels AS o (id, ws, competitor_id, external_id, permalink, posted_on, caption, transcript, views, likes, comments, hook, angle)
    SELECT x.id, $1, $2, x.external_id, x.permalink, x.posted_on, x.caption, x.transcript, x.views, x.likes, x.comments, x.hook, x.angle
    FROM jsonb_to_recordset($3::jsonb) AS x(id uuid, external_id text, permalink text, posted_on date, caption text, transcript text, views integer, likes integer, comments integer, hook text, angle text)
    ON CONFLICT (competitor_id, external_id) DO UPDATE SET caption = excluded.caption, permalink = coalesce(excluded.permalink, o.permalink),
      views = coalesce(excluded.views, o.views), likes = coalesce(excluded.likes, o.likes), comments = coalesce(excluded.comments, o.comments),
      transcript = CASE WHEN excluded.transcript <> '' THEN excluded.transcript ELSE o.transcript END,
      hook = CASE WHEN excluded.transcript = '' AND o.transcript <> '' THEN o.hook ELSE excluded.hook END,
      angle = CASE WHEN excluded.transcript = '' AND o.transcript <> '' THEN o.angle ELSE excluded.angle END
    RETURNING xmax = 0 AS added`, ws, competitorId, JSON.stringify(rows))
  const added = out.filter((r) => r.added).length
  return { added, updated: out.length - added }
}

export async function setTranscript(db: Queries, ws: string, brand: Brand, id: string, transcript: string): Promise<boolean> {
  const r = await db.get<{ caption: string }>('SELECT caption FROM reels WHERE id = $1 AND ws = $2', id, ws)
  if (!r) return false
  const { hook, angle } = readReel(r.caption, transcript, brand)
  await db.run('UPDATE reels SET transcript = $1, hook = $2, angle = $3 WHERE id = $4', transcript, hook, angle, id)
  return true
}

export const ownAds = (db: Queries, ws: string) =>
  db.all<OwnAd>('SELECT id, name, campaign, headline, body, hook, angle, format, dna_locked AS "dnaLocked" FROM own_ads WHERE ws = $1', ws)

export async function metricsByAd(db: Queries, ws: string): Promise<Map<string, DayMetrics[]>> {
  const rows = await db.all<DayMetrics & { ad_id: string }>('SELECT m.* FROM metrics m JOIN own_ads o ON o.id = m.ad_id WHERE o.ws = $1 ORDER BY m.date', ws)
  return Map.groupBy(rows, (r) => r.ad_id)
}

const guessFormat = (name: string, day: ImportedDay): Format =>
  /ugc|creator/i.test(name) ? 'ugc' : /carousel/i.test(name) ? 'carousel' : day.plays3s > 0 ? 'video' : 'image'

/** Re-importing a day replaces it, because Meta keeps revising recent days as late conversions arrive. */
export async function upsertPerformance(db: Db, ws: string, brand: Brand, days: ImportedDay[]): Promise<{ ads: number; days: number }> {
  const byAd = Map.groupBy(days, (d) => d.adId)
  const ads = [...byAd].map(([externalId, rows]) => {
    const r = rows.find((x) => x.body || x.headline) ?? rows[0]
    // Without ad copy, the ad name is the only text there is to classify.
    const dna = classify(r.headline || r.adName, r.body, brand.angles)
    return { id: uid(), external_id: externalId, name: r.adName, campaign: r.campaign, headline: r.headline, body: r.body, hook: dna.hook, angle: dna.angle, format: guessFormat(r.adName, rows.find((x) => x.plays3s > 0) ?? r) }
  })
  await db.tx(async (q) => {
    const ids = new Map((await q.all<{ id: string; external_id: string }>(`INSERT INTO own_ads AS o (id, ws, external_id, name, campaign, headline, body, hook, angle, format)
      SELECT x.id, $1, x.external_id, x.name, x.campaign, x.headline, x.body, x.hook, x.angle, x.format
      FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, external_id text, name text, campaign text, headline text, body text, hook text, angle text, format text)
      ON CONFLICT (ws, external_id) DO UPDATE SET name = excluded.name, campaign = excluded.campaign,
        headline = CASE WHEN excluded.headline <> '' THEN excluded.headline ELSE o.headline END,
        body = CASE WHEN excluded.body <> '' THEN excluded.body ELSE o.body END,
        hook = CASE WHEN o.dna_locked OR (excluded.body = '' AND o.body <> '') THEN o.hook ELSE excluded.hook END,
        angle = CASE WHEN o.dna_locked OR (excluded.body = '' AND o.body <> '') THEN o.angle ELSE excluded.angle END
      RETURNING id, external_id`, ws, JSON.stringify(ads))).map((r) => [r.external_id, r.id]))
    const rows = [...new Map(days.map((d) => [`${d.adId}\n${d.date}`, d])).values()].map((d) => ({
      ad_id: ids.get(d.adId), date: d.date, spend: d.spend, purchases: d.purchases, revenue: d.revenue,
      impressions: Math.round(d.impressions), reach: Math.round(d.reach), clicks: Math.round(d.clicks), plays3s: Math.round(d.plays3s), thruplays: Math.round(d.thruplays),
    }))
    await q.run(`INSERT INTO metrics (ad_id, date, spend, impressions, reach, clicks, purchases, revenue, plays3s, thruplays)
      SELECT x.ad_id, x.date, x.spend, x.impressions, x.reach, x.clicks, x.purchases, x.revenue, x.plays3s, x.thruplays
      FROM jsonb_to_recordset($1::jsonb) AS x(ad_id uuid, date date, spend double precision, impressions integer, reach integer, clicks integer, purchases double precision, revenue double precision, plays3s integer, thruplays integer)
      ON CONFLICT (ad_id, date) DO UPDATE SET spend = excluded.spend, impressions = excluded.impressions, reach = excluded.reach, clicks = excluded.clicks,
        purchases = excluded.purchases, revenue = excluded.revenue, plays3s = excluded.plays3s, thruplays = excluded.thruplays`, JSON.stringify(rows))
  })
  return { ads: byAd.size, days: days.length }
}

/** Angles are the brand's own list, so changing it means reading every ad again. */
export async function reclassify(db: Queries, ws: string, brand: Brand): Promise<void> {
  const library = (await db.all<{ id: string; headline: string; body: string }>('SELECT id, headline, body FROM library_ads WHERE ws = $1', ws))
    .map((a) => { const { hook, angle, evidence } = classify(a.headline, a.body, brand.angles); return { id: a.id, hook, angle, evidence } })
  await db.run('UPDATE library_ads l SET hook = x.hook, angle = x.angle, evidence = x.evidence FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, hook text, angle text, evidence jsonb) WHERE l.id = x.id', JSON.stringify(library))
  const posts = (await db.all<{ id: string; caption: string; transcript: string }>('SELECT id, caption, transcript FROM reels WHERE ws = $1', ws))
    .map((r) => ({ id: r.id, ...readReel(r.caption, r.transcript, brand) }))
  await db.run('UPDATE reels r SET hook = x.hook, angle = x.angle FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, hook text, angle text) WHERE r.id = x.id', JSON.stringify(posts))
  const own = (await db.all<{ id: string; name: string; headline: string; body: string }>('SELECT id, name, headline, body FROM own_ads WHERE ws = $1 AND NOT dna_locked', ws))
    .map((a) => { const { hook, angle } = classify(a.headline || a.name, a.body, brand.angles); return { id: a.id, hook, angle } })
  await db.run('UPDATE own_ads o SET hook = x.hook, angle = x.angle FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, hook text, angle text) WHERE o.id = x.id', JSON.stringify(own))
}
