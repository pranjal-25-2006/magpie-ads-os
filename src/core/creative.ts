import type { Palette, Template } from './types.ts'

export const RATIOS = { '1:1': [1080, 1080], '4:5': [1080, 1350], '9:16': [1080, 1920] } as const
export type Ratio = keyof typeof RATIOS

export interface CreativeInput {
  template: Template
  headline: string
  cta: string
  points: string[]
  brand: string
  palette: Palette
  productImage?: string
  /** which drawing stands in when there is no product photo */
  art?: 'tiffin' | 'box'
}

const FONT = `'Schibsted Grotesk', 'Helvetica Neue', Arial, sans-serif`
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const safeColor = (c: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : fallback)
const safeImage = (s?: string) => (s && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '')

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const inkOn = (hex: string) => (luminance(hex) > 0.36 ? '#161616' : '#ffffff')

/** Glyph widths are estimated because the same drawing also renders on the server, where there is no text measuring. */
const width = (s: string, size: number) =>
  [...s].reduce((w, c) => w + (/[ilj.,:;'!|I]/.test(c) ? 0.3 : /[mwMW@%]/.test(c) ? 0.88 : /[A-Z₹$€£0-9]/.test(c) ? 0.66 : c === ' ' ? 0.26 : 0.56), 0) * size

function wrap(text: string, max: number, size: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (line && width(next, size) > max) { out.push(line); line = word } else line = next
  }
  if (line) out.push(line)
  return out
}

/** Largest size at which the text fits the box. */
function fit(text: string, max: number, height: number, from: number, min = 34): { lines: string[]; size: number } {
  for (let size = from; ; size -= 4) {
    const lines = wrap(text, max, size)
    const fits = lines.length * size * 1.04 <= height && lines.every((l) => width(l, size) <= max)
    if (fits || size <= min) return { lines, size }
  }
}

function text(t: { lines: string[]; size: number }, x: number, top: number, fill: string, weight = 800, anchor = 'start') {
  return `<text x="${x}" fill="${fill}" font-family="${FONT}" font-weight="${weight}" font-size="${t.size}" letter-spacing="${-t.size * 0.025}" text-anchor="${anchor}">${t.lines
    .map((l, i) => `<tspan x="${x}" y="${Math.round(top + t.size * 0.8 + i * t.size * 1.04)}">${esc(l)}</tspan>`).join('')}</text>`
}

function pill(label: string, x: number, y: number, bg: string) {
  const w = width(label, 38) + 88
  return `<rect x="${x}" y="${y}" width="${w}" height="88" rx="44" fill="${bg}"/>${text({ lines: [label], size: 38 }, x + 44, y + 28, inkOn(bg), 700)}`
}

/** A steel tiffin with three stacked boxes, drawn in a 400 x 480 space. */
function tiffin(id: string, accent: string): string {
  const tier = (y: number, band = false) => `
    <rect x="70" y="${y}" width="260" height="96" rx="16" fill="url(#${id}s)"/>
    <rect x="70" y="${y}" width="260" height="12" rx="6" fill="#fff" opacity=".55"/>
    <rect x="70" y="${y + 80}" width="260" height="16" rx="8" fill="#1d2329" opacity=".22"/>
    ${band ? `<rect x="70" y="${y + 30}" width="260" height="38" fill="${accent}"/><circle cx="200" cy="${y + 49}" r="9" fill="${inkOn(accent)}"/>` : ''}`
  return `
    <ellipse cx="200" cy="462" rx="176" ry="16" fill="#000" opacity=".2"/>
    <path d="M150 78c-20-22 18-34 0-62M200 70c-20-24 18-36 0-66M250 78c-20-22 18-34 0-62" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" opacity=".8"/>
    <path d="M52 250V128q0-26 26-26h244q26 0 26 26v122" fill="none" stroke="#6d7780" stroke-width="16" stroke-linecap="round"/>
    <path d="M82 160q0-40 40-40h156q40 0 40 40z" fill="url(#${id}s)"/><rect x="172" y="92" width="56" height="32" rx="12" fill="${accent}"/>
    ${tier(160)}${tier(260, true)}${tier(360)}
    <rect x="42" y="236" width="24" height="196" rx="10" fill="#8b959d"/><rect x="334" y="236" width="24" height="196" rx="10" fill="#6d7780"/>`
}

/** A plain carton for brands that have not uploaded a photo, in the same 400 x 480 space. */
const carton = (id: string, accent: string) => `
    <ellipse cx="200" cy="462" rx="170" ry="16" fill="#000" opacity=".2"/>
    <path d="M60 130l140-52 140 52v290l-140 42-140-42z" fill="url(#${id}s)"/><path d="M200 184l140-54v290l-140 42z" fill="#1d2329" opacity=".2"/>
    <path d="M60 130l140-52 140 52-140 54z" fill="#fff" opacity=".6"/><path d="M60 236l140 50 140-50v84l-140 48-140-48z" fill="${accent}"/>`

/** Renders one ad as a standalone SVG string. Used by the app, the API and the PNG export, so they cannot disagree. */
export function renderCreative(input: CreativeInput, ratio: Ratio = '1:1', id = 'c'): string {
  const [W, H] = RATIOS[ratio]
  const uid = id.replace(/[^a-z0-9]/gi, '').slice(0, 24) || 'c'
  const ground = safeColor(input.palette.ground, '#f2b632')
  const ink = safeColor(input.palette.ink, '#1c1c1c')
  const accent = safeColor(input.palette.accent, '#d8432b')
  const on = inkOn(ground)
  const image = safeImage(input.productImage)
  const M = 76
  // Stories and reels put their own interface over the top and bottom of the frame.
  const top = ratio === '9:16' ? 260 : M
  const bottom = ratio === '9:16' ? H - 360 : H - M

  const product = (cx: number, base: number, h: number) => {
    const w = (h * 400) / 480
    return image
      ? `<image href="${image}" x="${cx - h / 2}" y="${base - h}" width="${h}" height="${h}" preserveAspectRatio="xMidYMax meet"/>`
      : `<svg x="${cx - w / 2}" y="${base - h}" width="${w}" height="${h}" viewBox="0 0 400 480" overflow="visible">${input.art === 'box' ? carton(uid, accent) : tiffin(uid, accent)}</svg>`
  }
  const brand = (fill: string, x = M, y = top) => text({ lines: [input.brand], size: 40 }, x, y, fill, 800)
  const head = input.headline
  const points = input.points.slice(0, 3)
  let art = ''

  switch (input.template) {
    case 'hero': {
      const t = fit(head, W - M * 2, (bottom - top) * 0.36, 128)
      const textTop = top + 76
      const ph = bottom - (textTop + t.lines.length * t.size * 1.04) - 30
      art = `<circle cx="${W * 0.66}" cy="${bottom - ph * 0.42}" r="${ph * 0.62}" fill="${accent}" opacity=".9"/>
        ${product(W * 0.66, bottom, ph)}${brand(on)}${text(t, M, textTop, on)}${pill(input.cta, M, bottom - 88, ink)}`
      break
    }
    case 'split': {
      const cut = Math.round(H * 0.54)
      const t = fit(head, W - M * 2, bottom - cut - 190, 104)
      art = `<rect y="${cut}" width="${W}" height="${H - cut}" fill="${ink}"/>
        <rect x="0" y="${cut - 74}" width="${W}" height="74" fill="${accent}"/>
        ${product(W / 2, cut - 20, cut - top - 50)}${brand(on)}${text(t, M, cut + 56, inkOn(ink))}${pill(input.cta, M, bottom - 88, accent)}`
      break
    }
    case 'note': {
      const paperTop = top + 84
      const paperH = bottom - paperTop - 20
      const t = fit(head, W - M * 2 - 130, paperH - 230, 148)
      const last = t.lines.length - 1
      art = `<g transform="rotate(-1.6 ${W / 2} ${H / 2})"><rect x="${M + 10}" y="${paperTop + 14}" width="${W - M * 2}" height="${paperH}" fill="#000" opacity=".16"/>
        <rect x="${M}" y="${paperTop}" width="${W - M * 2}" height="${paperH}" fill="#fffef8"/>
        <rect x="${W / 2 - 110}" y="${paperTop - 30}" width="220" height="60" fill="${accent}" opacity=".85"/>
        <rect x="${M + 56}" y="${paperTop + 96 + last * t.size * 1.04 + t.size * 0.5}" width="${width(t.lines[last], t.size) + 16}" height="${t.size * 0.36}" fill="${accent}" opacity=".35"/>
        ${text(t, M + 64, paperTop + 96, '#1b1b1b')}${text({ lines: [`From the team at ${input.brand}`], size: 38 }, M + 64, paperTop + paperH - 92, '#4d4d4d', 500)}</g>${brand(on)}`
      break
    }
    case 'offer': {
      const t = fit(head, W - M * 2 - 40, (bottom - top) * 0.4, 168)
      const boxH = t.lines.length * t.size * 1.04 + 90
      art = `<rect width="${W}" height="${H}" fill="${accent}"/>${product(W * 0.7, bottom, bottom - top - 90 - boxH - 20)}
        <rect x="${M - 20}" y="${top + 76}" width="${W - M * 2 + 40}" height="${boxH}" fill="${ground}"/>
        ${brand(inkOn(accent))}${text(t, M + 20, top + 120, on)}${pill(input.cta, M, bottom - 88, ink)}`
      break
    }
    case 'compare': {
      const t = fit(head, W - M * 2, 230, 96)
      const y = top + 96 + t.lines.length * t.size * 1.04 + 40
      const h = bottom - y
      const col = (W - M * 2 - 24) / 2
      const row = (h - 130) / Math.max(points.length, 1)
      const list = (x: number, fill: string, mark: string, items: string[]) => items.map((p, i) => {
        const f = fit(p, col - 130, row - 24, 46, 30)
        return `<path d="${mark}" transform="translate(${x + 34} ${y + 126 + i * row})" fill="none" stroke="${fill}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>${text(f, x + 96, y + 122 + i * row, fill, 600)}`
      }).join('')
      const ours = inkOn(accent)
      art = `${brand(on)}${text(t, M, top + 84, on)}
        <rect x="${M}" y="${y}" width="${col}" height="${h}" rx="20" fill="#fff" opacity=".62"/><rect x="${M + col + 24}" y="${y}" width="${col}" height="${h}" rx="20" fill="${accent}"/>
        ${text({ lines: ['The usual'], size: 44 }, M + 34, y + 38, '#3a3a3a', 700)}${text({ lines: [input.brand], size: 44 }, M + col + 58, y + 38, ours, 800)}
        ${list(M, '#5c5c5c', 'M0 0L34 34M34 0L0 34', ['Takes more time', 'Hit and miss', 'Same again tomorrow'].slice(0, points.length))}${list(M + col + 24, ours, 'M0 18L14 34L40 2', points)}`
      break
    }
    case 'proof': {
      const t = fit(head, W - M * 2, (bottom - top) * 0.52, 176)
      const ph = Math.min((bottom - top) * 0.36, 460)
      art = `<rect width="${W}" height="${H}" fill="${ink}"/><rect y="${bottom - ph * 0.42}" width="${W}" height="${H}" fill="${ground}"/>
        ${product(W * 0.76, bottom, ph)}${brand(inkOn(ink))}${text(t, M, top + 96, inkOn(ink))}${pill(input.cta, M, bottom - 88, accent)}`
      break
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${input.brand} ad: ${head}`)}"><defs><linearGradient id="${uid}s"><stop offset="0" stop-color="#8d979f"/><stop offset=".22" stop-color="#f4f7f8"/><stop offset=".55" stop-color="#c3cbd0"/><stop offset="1" stop-color="#7c868e"/></linearGradient></defs><rect width="${W}" height="${H}" fill="${ground}"/>${art}</svg>`
}
