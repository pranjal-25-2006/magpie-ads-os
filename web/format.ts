export function money(n: number | null | undefined, currency: string, compact = false): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'None yet'
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: compact && n >= 1e5 ? 1 : 0, notation: compact && n >= 1e5 ? 'compact' : 'standard' }).format(n)
}
export const pct = (n: number | null, digits = 1) => (n === null ? 'n/a' : `${(n * 100).toFixed(digits)}%`)
export const count = (n: number) => new Intl.NumberFormat('en-IN').format(Math.round(n))
export const day = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
export const plural = (n: number, one: string, many = one + 's') => `${count(n)} ${n === 1 ? one : many}`
export const short = (n: number | null) => (n === null ? 'n/a' : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n))
