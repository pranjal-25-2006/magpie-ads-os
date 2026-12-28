import type { Brand, VariantDraft } from './types.ts'

export interface Check { level: 'block' | 'warn'; message: string }

export const LIMITS = { primaryBeforeMore: 125, headline: 40 }

/** Every number the brand has actually stated. Anything else in generated copy is an invented claim. */
function knownNumbers(brand: Brand): Set<string> {
  const source = [brand.offer, brand.product, String(brand.price), ...brand.proofPoints].join(' ')
  return new Set(numbers(source))
}
const numbers = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''))

export function checkCopy(v: Pick<VariantDraft, 'headline' | 'body' | 'points'>, brand: Brand): Check[] {
  const checks: Check[] = []
  const all = [v.headline, v.body, ...v.points].join('\n')

  const known = knownNumbers(brand)
  const invented = [...new Set(numbers(all))].filter((n) => !known.has(n))
  if (invented.length)
    checks.push({ level: 'block', message: `Not in your brand facts: ${invented.join(', ')}. Remove it, or add the proof in Settings.` })

  const banned = brand.bannedWords.filter((w) => w && all.toLowerCase().includes(w.toLowerCase()))
  if (banned.length) checks.push({ level: 'block', message: `Uses a word you banned: ${banned.join(', ')}.` })

  if (/\b(are you|you're|your)\s+(\w+\s+)?(overweight|fat|diabetic|depressed|broke|in debt|disabled|divorced|bald)\b/i.test(all))
    checks.push({ level: 'block', message: 'Implies something personal about the reader, which Meta ad policy does not allow.' })

  if (/\b(guaranteed results?|cure[sd]?|miracle|100% (safe|effective))\b/i.test(all))
    checks.push({ level: 'block', message: 'Makes an absolute claim that ad review is likely to reject.' })

  if (v.headline.length > LIMITS.headline)
    checks.push({ level: 'warn', message: `Headline is ${v.headline.length} characters. Past ${LIMITS.headline} it can be cut off.` })

  if (v.body.length > LIMITS.primaryBeforeMore)
    checks.push({ level: 'warn', message: `Primary text is ${v.body.length} characters. Past ${LIMITS.primaryBeforeMore} it folds behind "See more".` })

  if (/\b[A-Z]{4,}\b.*\b[A-Z]{4,}\b/.test(all) || /!{2,}/.test(all))
    checks.push({ level: 'warn', message: 'Heavy capitals or exclamation marks read as spam.' })

  return checks
}
