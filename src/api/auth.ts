const enc = new TextEncoder()
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16))

const ROUNDS = 600_000

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256))
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `${ROUNDS}:${hex(salt)}:${await derive(password, salt, ROUNDS)}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [rounds, salt, want] = stored.split(':')
  const got = await derive(password, unhex(salt), Number(rounds))
  let diff = got.length ^ want.length
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i)
  return diff === 0
}

export const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)))
export const hashToken = async (t: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)))

/** Fixed-window limiter, held in memory: enough for one server process. */
export class RateLimit {
  private hits = new Map<string, { n: number; reset: number }>()
  constructor(private max: number, private windowMs: number) {}
  allow(key: string, now = Date.now()): boolean {
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.reset < now) this.hits.delete(k)
    const h = this.hits.get(key)
    if (!h || h.reset < now) { this.hits.set(key, { n: 1, reset: now + this.windowMs }); return true }
    return ++h.n <= this.max
  }
}
