import { isDay } from './dates.ts'
import { ImportError, parseCsv } from './csv.ts'
import type { Hook, Palette } from './types.ts'

/** Counts are null when Instagram hides them or the source did not have them, which is not the same as zero. */
export interface ReelInput {
  externalId: string; permalink: string | null; postedOn: string; caption: string; transcript: string
  views: number | null; likes: number | null; comments: number | null
}
export interface Reel extends ReelInput {
  id: string; competitorId: string; competitor: string; handle: string | null; palette: Palette
  hook: Hook; angle: string; saved: boolean; note: string
}
export interface ScoredReel extends Reel {
  /** likes and comments out of views */
  engagement: number | null
  /** views against the median of the same brand's other reels, or null when there are too few to compare */
  lift: number | null
  breakout: boolean
}

export const BREAKOUT = 3
const MIN_PEERS = 4

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Raw views reward big accounts. Comparing a reel with its own brand's usual reach shows which idea did the work,
 * and the median keeps one viral post from hiding the next.
 */
export function scoreReels(reels: Reel[]): ScoredReel[] {
  const byBrand = Map.groupBy(reels.filter((r) => r.views !== null), (r) => r.competitorId)
  return reels.map((r) => {
    const peers = (byBrand.get(r.competitorId) ?? []).filter((p) => p !== r).map((p) => p.views!)
    const usual = peers.length >= MIN_PEERS ? median(peers) : 0
    const lift = r.views !== null && usual > 0 ? r.views / usual : null
    const known = r.likes !== null || r.comments !== null
    return { ...r, engagement: r.views && known ? ((r.likes ?? 0) + (r.comments ?? 0)) / r.views : null, lift, breakout: (lift ?? 0) >= BREAKOUT }
  }).sort((a, b) => b.postedOn.localeCompare(a.postedOn) || (b.views ?? 0) - (a.views ?? 0))
}

/** Reads "7.0K", "1.2M", "12,400" and "3 lakh". Empty and "-" mean unknown. */
export function parseCount(raw: string): number | null {
  const s = raw.trim().replace(/,/g, '')
  if (!s || s === '-') return null
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(k|m|lakh)?$/i)
  if (!m) return NaN
  return Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, lakh: 1e5 }[(m[2] ?? '').toLowerCase()] ?? 1))
}

const COLUMNS = {
  brand: /^(brand|brand name|account|account name|competitor|owner full name)$/i,
  handle: /^(insta id|instagram id|handle|username|owner username)$/i,
  url: /^(url|link|permalink|reel url|post url)$/i,
  date: /^(upload date|posted|posted on|date|timestamp|published)$/i,
  views: /^(views|plays|view count|video plays|video view count|video play count)$/i,
  likes: /^(likes|like count|likes count)$/i,
  comments: /^(comments|comment count|comments count)$/i,
  caption: /^(caption|description|text)$/i,
  transcript: /^(transcript|transcription|script)$/i,
}

export type ReelRow = ReelInput & { brand: string; handle: string | null }
/** One name for a reel however it arrived, so a sync, a CSV and a reel typed by hand never store it twice. */
export const reelKey = (r: Pick<ReelInput, 'permalink' | 'postedOn' | 'caption' | 'transcript'>) =>
  r.permalink?.replace(/[?#].*$/, '').replace(/\/$/, '') ?? `${r.postedOn}:${(r.caption || r.transcript).trim().slice(0, 80)}`
export const cleanHandle = (s: string) => s.trim().replace(/^@/, '').toLowerCase()

/** Reads a reel export from any scraper or sheet that names its columns in plain words. */
export function parseReelsCsv(text: string): ReelRow[] {
  const [header, ...rows] = parseCsv(text)
  if (!header) throw new ImportError('The file is empty.')
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, re]) => [k, header.findIndex((h) => re.test(h.trim()))])) as Record<keyof typeof COLUMNS, number>
  const missing = [at.brand < 0 && at.handle < 0 && 'Brand name', at.date < 0 && 'Upload date', at.views < 0 && 'Views', at.caption < 0 && at.url < 0 && 'Caption'].filter(Boolean)
  if (missing.length) throw new ImportError(`Missing columns: ${missing.join(', ')}.`)
  return rows.map((r, i) => {
    const str = (k: keyof typeof COLUMNS) => (at[k] >= 0 ? (r[at[k]] ?? '').trim().replace(/^'(?=[=+\-@\t\r])/, '') : '') // our own export puts ' before text a spreadsheet would run
    const num = (k: 'views' | 'likes' | 'comments') => {
      const n = parseCount(str(k))
      if (Number.isNaN(n) || (n ?? 0) > 2e9) throw new ImportError(`Row ${i + 2}: "${str(k)}" is not a number of ${k}.`)
      return n
    }
    const postedOn = str('date').slice(0, 10)
    if (!isDay(postedOn)) throw new ImportError(`Row ${i + 2}: "${str('date')}" is not a date. Use YYYY-MM-DD.`)
    const handle = cleanHandle(str('handle')) || null
    const brand = str('brand') || handle
    if (!brand) throw new ImportError(`Row ${i + 2} has no brand.`)
    // Only web links are kept, because the app shows them as something to click.
    const permalink = /^https?:\/\//i.test(str('url')) ? str('url').slice(0, 500) : null
    const caption = str('caption').slice(0, 5000)
    const transcript = str('transcript').slice(0, 20_000)
    return {
      brand: brand.slice(0, 60), handle: handle?.slice(0, 60) ?? null, permalink, postedOn, caption, transcript,
      externalId: reelKey({ permalink, postedOn, caption, transcript }),
      views: num('views'), likes: num('likes'), comments: num('comments'),
    }
  })
}
