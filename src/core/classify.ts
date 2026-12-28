import type { Angle, Hook } from './types.ts'

/** Phrases that mark each hook. Weights favour phrases that rarely appear in any other kind of ad. */
const RULES: Record<Hook, [RegExp, number][]> = {
  founder: [
    [/\b(i|we) (started|built|founded|quit|made this)\b/i, 4],
    [/\b(my|our) (founder|co-?founder|mother|mom|dad|father|garage|kitchen table)\b/i, 3],
    [/\bfounder\b/i, 2],
  ],
  comparison: [
    [/\b(vs\.?|versus|compared (to|with))\b/i, 4],
    [/\b(instead of|better than|cheaper than|unlike|the difference between)\b/i, 3],
    [/\b(ours|theirs|other brands|ordinary)\b/i, 2],
  ],
  proof: [
    [/\b[\d,.]+\s?(k|lakh|m|million)?\+?\s(customers|people|reviews|orders|families|offices|sold|professionals)\b/i, 4],
    [/\b(rated|★|stars?|reviews?|best[- ]?seller|as seen in|trusted by|loved by)\b/i, 3],
    [/["“][^"”]{12,}["”]/, 2],
  ],
  offer: [
    [/\b\d+\s?% off\b/i, 4],
    [/\b(sale|free (shipping|delivery|gift)|buy (one|1|two|2)|coupon|use code|ends (tonight|sunday|today|soon)|last chance|limited time|save (₹|\$|€|£|rs))/i, 3],
  ],
  demo: [
    [/\b(watch|see) (it|how|this|what)\b/i, 3],
    [/\b(how it works|step \d|in (three|3|two|2) steps|just (plug|press|open|add)|plug it in)\b/i, 3],
    [/\bhere'?s (how|what)\b/i, 2],
  ],
  question: [
    [/^[^.!?\n]{4,110}\?/, 3],
    [/\b(did you know|ever wonder(ed)?|what if|why do)\b/i, 2],
  ],
  result: [
    [/\b(after|in) \d+ (days|weeks|months|lunches)\b/i, 3],
    [/\b(i saved|we saved|no more|never again|finally|changed my|went from)\b/i, 3],
  ],
  pain: [
    [/\b(tired of|sick of|fed up|stop (settling|waiting|paying|eating|reheating)|hate|worst part|struggling|still (waiting|eating|paying|queu))/i, 4],
    [/\b(cold|soggy|oily|overpriced|leaking|stuck|queue)\b/i, 1],
  ],
}

export interface Classification { hook: Hook; angle: string; evidence: string[]; confident: boolean }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Reads the hook and the angle from ad copy, and keeps the phrases that decided it so a person can check the call. */
export function classify(headline: string, body: string, angles: Angle[]): Classification {
  const text = `${body}\n${headline}`.trim()
  const evidence: string[] = []

  let hook: Hook = 'pain'
  let best = 0
  let runnerUp = 0
  let hookPhrase = ''
  for (const [name, rules] of Object.entries(RULES) as [Hook, [RegExp, number][]][]) {
    let score = 0
    let phrase = ''
    for (const [re, weight] of rules) {
      const m = text.match(re)
      if (!m) continue
      // The opening line is what stops the scroll, so a phrase there counts double.
      score += (m.index ?? 0) < 60 ? weight * 2 : weight
      phrase ||= m[0]
    }
    if (score > best) {
      runnerUp = best
      best = score
      hook = name
      hookPhrase = phrase
    } else if (score > runnerUp) runnerUp = score
  }
  if (hookPhrase) evidence.push(hookPhrase.trim())

  let angle = angles[0]?.id ?? 'general'
  let angleBest = 0
  for (const a of angles) {
    const hits = a.keywords.filter((k) => k && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(k)}`, 'iu').test(text))
    if (hits.length > angleBest) {
      angleBest = hits.length
      angle = a.id
      evidence.splice(hookPhrase ? 1 : 0, Infinity, ...hits.slice(0, 3))
    }
  }
  return { hook, angle, evidence, confident: best >= 3 && best > runnerUp && angleBest > 0 }
}
