import { isDay } from './dates.ts'
import type { DayMetrics } from './types.ts'

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((x) => x.trim())) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.some((x) => x.trim())) rows.push(row)
  return rows
}

/** Quotes cells, and defuses ones a spreadsheet would run as a formula. */
export function toCsv(rows: (string | number)[][]): string {
  return rows
    .map((r) => r.map((v) => {
      const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v)
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }).join(','))
    .join('\r\n')
}

export interface ImportedDay extends DayMetrics {
  adId: string; adName: string; campaign: string; headline: string; body: string
}

const COLUMNS: Record<string, RegExp> = {
  adId: /^ad id$/i,
  adName: /^ad name$/i,
  campaign: /^campaign name$/i,
  day: /^day$/i,
  start: /^reporting starts$/i,
  end: /^reporting ends$/i,
  spend: /^amount spent( \(\w+\))?$/i,
  impressions: /^impressions$/i,
  reach: /^reach$/i,
  clicks: /^(link clicks|inline link clicks)$/i,
  purchases: /^(purchases|website purchases)$/i,
  results: /^results$/i,
  revenue: /^(purchases conversion value|website purchases conversion value|purchase conversion value)$/i,
  plays3s: /^3-second video plays$/i,
  thruplays: /^thruplays$/i,
  headline: /^(headline|title|title \(ad settings\))$/i,
  body: /^(body|primary text|body \(ad settings\))$/i,
}

export class ImportError extends Error {}

/** Reads an ad-level, by-day export from Meta Ads Manager. */
export function parsePerformanceCsv(text: string): ImportedDay[] {
  const [header, ...rows] = parseCsv(text)
  if (!header) throw new ImportError('The file is empty.')
  const at: Record<string, number> = {}
  for (const [key, re] of Object.entries(COLUMNS)) at[key] = header.findIndex((h) => re.test(h.trim()))

  const missing = [
    at.adName < 0 && 'Ad name', at.spend < 0 && 'Amount spent', at.impressions < 0 && 'Impressions',
    at.day < 0 && at.start < 0 && 'Day',
  ].filter(Boolean)
  if (missing.length) throw new ImportError(`Missing columns: ${missing.join(', ')}.`)

  const str = (r: string[], k: string) => (at[k] >= 0 ? (r[at[k]] ?? '').trim() : '')
  const num = (r: string[], k: string, line: number) => {
    const raw = str(r, k).replace(/[^\d.-]/g, '')
    const n = raw === '' || raw === '-' ? 0 : Number(raw)
    if (!Number.isFinite(n) || n < 0) throw new ImportError(`Row ${line}: "${str(r, k)}" is not a valid ${k}.`)
    return n
  }

  return rows.flatMap((r, i) => {
    const line = i + 2
    const adName = str(r, 'adName')
    if (!adName) return [] // Ads Manager adds a totals row with no ad name
    const date = str(r, 'day') || str(r, 'start')
    if (!isDay(date)) throw new ImportError(`Row ${line}: "${date}" is not a YYYY-MM-DD date.`)
    if (at.day < 0 && str(r, 'end') && str(r, 'end') !== date)
      throw new ImportError('This export covers several days per row. In Ads Manager, add Breakdown > By time > Day, then export again.')
    return [{
      adId: str(r, 'adId') || `name:${adName}`, adName, campaign: str(r, 'campaign'),
      headline: str(r, 'headline'), body: str(r, 'body'), date,
      spend: num(r, 'spend', line), impressions: num(r, 'impressions', line), reach: num(r, 'reach', line),
      clicks: num(r, 'clicks', line), purchases: num(r, at.purchases >= 0 ? 'purchases' : 'results', line),
      revenue: num(r, 'revenue', line), plays3s: num(r, 'plays3s', line), thruplays: num(r, 'thruplays', line),
    }]
  })
}
