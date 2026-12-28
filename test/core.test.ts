import { describe, expect, it } from 'vitest'
import { fatigue, gapMap, reportAds, scoreLibrary, strength, total, verdict } from '../src/core/analysis.ts'
import { classify } from '../src/core/classify.ts'
import { composeFromTemplates } from '../src/core/compose.ts'
import { renderCreative } from '../src/core/creative.ts'
import { parseCsv, parsePerformanceCsv, toCsv } from '../src/core/csv.ts'
import { addDays, isDay } from '../src/core/dates.ts'
import { checkCopy } from '../src/core/policy.ts'
import { countInterval, cpaInterval } from '../src/core/stats.ts'
import { HOOKS, TEMPLATES, type DayMetrics } from '../src/core/types.ts'
import { DEMO_BRAND } from '../src/demo/seed.ts'

const day = (date: string, o: Partial<DayMetrics> = {}): DayMetrics => ({ date, spend: 0, impressions: 0, reach: 0, clicks: 0, purchases: 0, revenue: 0, plays3s: 0, thruplays: 0, ...o })

describe('stats', () => {
  it('matches the exact 90% Poisson interval closely', () => {
    // exact values from the chi-squared method: n=10 -> 5.43 to 16.96, n=0 -> upper 3.00 one-sided
    const c = countInterval(10)
    expect(c.low).toBeCloseTo(5.43, 1)
    expect(c.high).toBeCloseTo(16.96, 1)
    expect(countInterval(0).high).toBeCloseTo(3.0, 0)
  })
  it('has no upper CPA bound without purchases', () => {
    expect(cpaInterval(1000, 0)).toMatchObject({ value: null, high: Infinity })
  })
})

describe('verdict', () => {
  const v = (spend: number, purchases: number) => verdict(total([day('2027-01-01', { spend, purchases })]), 500).verdict
  it('waits for two target CPAs of spend', () => expect(v(900, 0)).toBe('learning'))
  it('does not scale a lucky start', () => expect(v(1200, 4)).toBe('keep'))
  it('scales when the whole range beats target', () => expect(v(12000, 40)).toBe('scale'))
  it('cuts when the whole range misses target', () => expect(v(12000, 10)).toBe('cut'))
  it('cuts an ad that spent plenty and sold nothing', () => expect(v(3000, 0)).toBe('cut'))
})

describe('fatigue', () => {
  const run = (rate: (i: number) => number, impressions: number, n = 30) =>
    fatigue(Array.from({ length: n }, (_, i) => day(addDays('2027-01-01', i), { impressions, clicks: Math.round(impressions * rate(i)) })))
  it('flags a real decline', () => expect(run((i) => 0.02 - i * 0.0004, 10000)?.drop).toBeGreaterThan(0.4))
  it('ignores a steady ad', () => expect(run(() => 0.02, 10000)).toBeNull())
  it('ignores the same decline on too little traffic', () => expect(run((i) => 0.02 - i * 0.0003, 100)).toBeNull())
  it('needs 14 delivering days', () => expect(run((i) => 0.02 - i * 0.001, 10000, 13)).toBeNull())
})

describe('classify', () => {
  const c = (body: string, headline = '') => classify(headline, body, DEMO_BRAND.angles)
  it.each([
    ['Tired of the microwave queue?', 'pain', 'queue'],
    ['Steel vs plastic: no contest.', 'comparison', 'steel'],
    ['12,000 customers love home food from us.', 'proof', 'home'],
    ['20% off the car kit.', 'offer', 'travel'],
    ['We started this at our kitchen table.', 'founder', 'home'],
    ['Watch how it works at your desk.', 'demo', 'queue'],
    ['What did you spend on delivery last week?', 'question', 'money'],
  ])('%s', (text, hook, angle) => expect(c(text)).toMatchObject({ hook, angle }))
  it('keeps the phrases that decided it', () => expect(c('Tired of the microwave queue?').evidence).toEqual(['Tired of', 'microwave', 'queue']))
  it('does not match a keyword inside another word', () => expect(c('Discard the old box, stop waiting.').evidence).not.toContain('car'))
  it('survives regex characters in a keyword', () => {
    expect(classify('', 'We love c++ (really)', [{ id: 'x', name: 'x', keywords: ['c++', '(really'], pain: '', payoff: '' }]).angle).toBe('x')
  })
})

describe('strength and gaps', () => {
  const lib = (o: object) => ({ id: 'a', competitorId: 'c', competitor: 'Rival', palette: DEMO_BRAND.palette, hook: 'pain', angle: 'queue', format: 'image', headline: '', body: '', cta: '', startedOn: '2026-10-01', endedOn: null, variants: 7, snapshotUrl: null, evidence: [], saved: false, note: '', ...o }) as never
  it('tops out at 100', () => expect(strength({ startedOn: '2020-01-01', endedOn: null, variants: 50 }, '2027-01-15')).toBe(100))
  it('counts both the first and last day', () => expect(scoreLibrary([lib({ startedOn: '2027-01-15' })], '2027-01-15')[0].days).toBe(1))
  it('opens a gap where a rival is proven and we have nothing, and closes it once we test', () => {
    const scored = scoreLibrary([lib({})], '2027-01-15')
    const cell = (reports: never[]) => gapMap(scored, reports, DEMO_BRAND.angles, 650).find((c) => c.hook === 'pain' && c.angle === 'queue')!
    expect(cell([]).state).toBe('gap')
    const ad = { id: 'o', name: 'n', headline: '', body: '', campaign: '', hook: 'pain', angle: 'queue', format: 'image', dnaLocked: false } as const
    const own = reportAds([ad], new Map([['o', [day('2027-01-14', { spend: 100, impressions: 500 })]]]), DEMO_BRAND, '2027-01-01', '2027-01-14')
    expect(cell(own as never).state).toBe('testing')
  })
})

describe('csv', () => {
  it('reads quotes, commas, newlines and CRLF', () => expect(parseCsv('a,"b, ""c""\nd"\r\n1,2')).toEqual([['a', 'b, "c"\nd'], ['1', '2']]))
  it('defuses formulas on the way out', () => expect(toCsv([['=1+1', 'ok', -3]])).toBe("'=1+1,ok,-3"))
  const head = 'Ad name,Day,Amount spent (INR),Impressions,Link clicks,Purchases,Purchases conversion value\n'
  it('reads an Ads Manager export and skips the totals row', () => {
    const rows = parsePerformanceCsv('\uFEFF' + head + ',,"1,200.50",900,,,\nDesk,2027-01-02,"1,200.50",900,12,2,4998')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ adName: 'Desk', spend: 1200.5, purchases: 2, clicks: 12, revenue: 4998 })
  })
  it('explains what is wrong', () => {
    expect(() => parsePerformanceCsv('Ad name,Day\nx,2027-01-01')).toThrow('Amount spent, Impressions')
    expect(() => parsePerformanceCsv(head + 'x,02/01/2027,1,1,1,1,1')).toThrow('Row 2')
    expect(() => parsePerformanceCsv('Ad name,Reporting starts,Reporting ends,Amount spent (INR),Impressions\nx,2027-01-01,2027-01-31,5,5')).toThrow('Breakdown')
  })
  it('rejects impossible dates', () => expect(isDay('2027-02-30')).toBe(false))
})

describe('copy checks', () => {
  const check = (body: string, headline = 'Hot lunch') => checkCopy({ headline, body, points: [] }, DEMO_BRAND)
  it('blocks numbers the brand never stated', () => expect(check('Loved by 10,000 people.')[0]).toMatchObject({ level: 'block' }))
  it('allows stated numbers and the price', () => expect(check('Heats in 30 minutes. ₹2,499.')).toEqual([]))
  it('blocks banned words', () => expect(check('A cheap lunch.')[0].message).toContain('cheap'))
  it('warns when text folds', () => expect(check('a '.repeat(80))[0]).toMatchObject({ level: 'warn' }))
})

describe('template writer', () => {
  it('passes its own claim checks for every hook and angle', () => {
    for (const hook of HOOKS) for (const angle of DEMO_BRAND.angles) {
      const out = composeFromTemplates(DEMO_BRAND, { hook, angle, audience: '', direction: '', count: 6 })
      expect(out).toHaveLength(6)
      for (const v of out) expect(checkCopy(v, DEMO_BRAND).filter((x) => x.level === 'block'), JSON.stringify(v)).toEqual([])
      expect(new Set(out.map((v) => v.headline + v.template)).size).toBe(6)
    }
  })
  it('works for a brand with no facts yet', () => {
    const bare = { ...DEMO_BRAND, proofPoints: [], offer: '' }
    expect(composeFromTemplates(bare, { hook: 'offer', angle: bare.angles[0], audience: '', direction: '', count: 3 }).map((v) => v.body).join()).not.toContain('undefined')
  })
})

describe('creative', () => {
  it.each(TEMPLATES)('%s escapes text and stays well formed', (template) => {
    const svg = renderCreative({ template, headline: '<script>"x"&', cta: 'Shop now', points: ['<b>'], brand: 'A&B', palette: { ground: 'red"/><script>', ink: '#000000', accent: '#ffffff' }, productImage: 'https://evil.test/x.png' }, '4:5', 'id')
    expect(svg).not.toMatch(/<script|<b>|evil|NaN|undefined/)
  })
})
