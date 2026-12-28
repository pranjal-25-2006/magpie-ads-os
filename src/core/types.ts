export const HOOKS = ['pain', 'question', 'proof', 'comparison', 'offer', 'demo', 'founder', 'result'] as const
export type Hook = (typeof HOOKS)[number]
export const HOOK_LABEL: Record<Hook, string> = {
  pain: 'Pain point', question: 'Question', proof: 'Social proof', comparison: 'Comparison',
  offer: 'Offer', demo: 'Demo', founder: 'Founder story', result: 'Result',
}

export const FORMATS = ['image', 'video', 'carousel', 'ugc'] as const
export type Format = (typeof FORMATS)[number]
export const FORMAT_LABEL: Record<Format, string> = {
  image: 'Image', video: 'Video', carousel: 'Carousel', ugc: 'Creator video',
}

export const TEMPLATES = ['hero', 'split', 'note', 'offer', 'compare', 'proof'] as const
export type Template = (typeof TEMPLATES)[number]

export const CTAS = ['Shop now', 'Learn more', 'Get offer', 'Order now', 'Sign up'] as const
export type Cta = (typeof CTAS)[number]

/** A selling theme. `pain` is a gerund phrase and `payoff` a noun phrase, so the template writer can slot them in. */
export interface Angle { id: string; name: string; keywords: string[]; pain: string; payoff: string }

export interface Palette { ground: string; ink: string; accent: string }

export interface Brand {
  name: string
  product: string
  price: number
  currency: string
  targetCpa: number
  offer: string
  audiences: string[]
  proofPoints: string[]
  bannedWords: string[]
  voice: string
  angles: Angle[]
  palette: Palette
  /** data: URI of a product photo; the drawn placeholder is used when empty */
  productImage: string
}

export interface Dna { hook: Hook; angle: string; format: Format }

export interface LibraryAd extends Dna {
  id: string
  competitorId: string
  competitor: string
  palette: Palette
  headline: string
  body: string
  cta: string
  startedOn: string
  endedOn: string | null
  variants: number
  snapshotUrl: string | null
  evidence: string[]
  saved: boolean
  note: string
}

export interface OwnAd extends Dna {
  id: string
  name: string
  headline: string
  body: string
  campaign: string
  dnaLocked: boolean
}

export interface DayMetrics {
  date: string
  spend: number
  impressions: number
  reach: number
  clicks: number
  purchases: number
  revenue: number
  plays3s: number
  thruplays: number
}

export interface VariantDraft {
  headline: string
  body: string
  cta: Cta
  template: Template
  points: string[]
  rationale: string
}
