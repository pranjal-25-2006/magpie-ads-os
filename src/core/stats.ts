export interface Interval { low: number; high: number }

/**
 * 90% interval for a Poisson count (Byar's approximation).
 * Purchases on one ad are few, so a CPA without an interval invites cutting ads on noise.
 */
export function countInterval(n: number, z = 1.645): Interval {
  const up = n + 1
  return {
    low: n === 0 ? 0 : n * (1 - 1 / (9 * n) - z / (3 * Math.sqrt(n))) ** 3,
    high: up * (1 - 1 / (9 * up) + z / (3 * Math.sqrt(up))) ** 3,
  }
}

/** Cost per purchase with its interval. `high` is Infinity when zero purchases are plausible. */
export function cpaInterval(spend: number, purchases: number): Interval & { value: number | null } {
  const c = countInterval(purchases)
  return {
    value: purchases > 0 ? spend / purchases : null,
    low: spend / c.high,
    high: c.low > 0 ? spend / c.low : Infinity,
  }
}

/** z score for the difference between two proportions; positive when the first is larger. */
export function proportionZ(x1: number, n1: number, x2: number, n2: number): number {
  if (!n1 || !n2) return 0
  const p = (x1 + x2) / (n1 + n2)
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2))
  return se === 0 ? 0 : (x1 / n1 - x2 / n2) / se
}

export const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null)
