import { addDays } from '../core/dates.ts'
import type { ImportedDay } from '../core/csv.ts'
import type { Brand, Format, Palette } from '../core/types.ts'
import type { Db } from '../api/db.ts'
import { uid, upsertLibrary, upsertPerformance, upsertReels } from '../api/store.ts'
import { demoHandle, demoReels } from './reels.ts'

// Garam, its competitors and every number here are invented for the demo.

export const DEMO_BRAND: Brand = {
  name: 'Garam', product: 'An electric steel lunchbox that heats home food at your desk', price: 2499, currency: 'INR', targetCpa: 650,
  offer: 'Free insulated bag with every box',
  audiences: ['Office workers who carry lunch', 'Parents packing for the family', 'Site and field teams'],
  proofPoints: ['Heats in 30 minutes', 'Food-grade 304 steel', '12-month replacement warranty', 'Leak-locked lid'],
  bannedWords: ['cheap', 'hack', 'guilt-free'], voice: 'Warm, dry and practical. Talks like a colleague, never like a hoarding.',
  angles: [
    { id: 'queue', name: 'Microwave queue', keywords: ['microwave', 'queue', 'line', 'pantry', 'desk'], pain: 'waiting for the office microwave', payoff: 'a hot lunch at your desk' },
    { id: 'home', name: 'Home food', keywords: ['home', 'mom', 'mother', 'dal', 'homemade', 'kitchen', 'family'], pain: 'eating canteen food again', payoff: 'home food that tastes like home' },
    { id: 'money', name: 'Beats delivery', keywords: ['delivery', 'ordering', 'order in', 'spend', 'bill', 'saved', 'app'], pain: 'paying for delivery every afternoon', payoff: 'a lunch you already paid for' },
    { id: 'health', name: 'Eat better', keywords: ['healthy', 'oily', 'protein', 'calorie', 'diet', 'fresh', 'energy'], pain: 'settling for oily takeaway', payoff: 'the meal you actually planned' },
    { id: 'steel', name: 'Steel, not plastic', keywords: ['steel', 'plastic', 'leak', 'warranty', 'bpa'], pain: 'reheating food in plastic', payoff: 'steel from lid to base' },
    { id: 'travel', name: 'Site and travel', keywords: ['road', 'site', 'car', 'travel', 'truck', 'train', 'anywhere'], pain: 'eating cold food on the road', payoff: 'a hot meal anywhere with a plug' },
  ],
  palette: { ground: '#f4b32c', ink: '#1f3d2b', accent: '#d9402a' }, productImage: '',
}

const RIVALS: Record<string, Palette> = {
  Warmloop: { ground: '#2c6fd1', ink: '#0f2347', accent: '#ffd447' },
  Steelpod: { ground: '#d5dadd', ink: '#23292e', accent: '#e0483c' },
  Tiffora: { ground: '#f29bb0', ink: '#5a1230', accent: '#fff0c9' },
  Lunchcraft: { ground: '#4a9a72', ink: '#0f2d20', accent: '#ffe07a' },
  Heatly: { ground: '#ef7a45', ink: '#33160b', accent: '#2b2b6e' },
}

type Row = [brand: keyof typeof RIVALS, format: Format, startedDaysAgo: number, endedDaysAgo: number | null, versions: number, headline: string, body: string, cta: string]
const LIBRARY: Row[] = [
  ['Warmloop', 'ugc', 124, null, 6, 'Skip the queue', 'Tired of standing in the microwave queue for half your lunch break? Plug in at your desk and eat on time.', 'Shop now'],
  ['Warmloop', 'video', 96, null, 5, 'We quit the delivery apps', 'After 30 days of packing lunch, we saved the delivery bill we never looked at. Here is the maths.', 'Learn more'],
  ['Warmloop', 'video', 71, null, 4, 'Watch it heat', 'Watch how it works: pack last night\'s dal, plug it in at your desk, open it hot.', 'Shop now'],
  ['Warmloop', 'image', 44, 9, 2, '20% off this week', '20% off every heated lunchbox. Ends Sunday. Your desk deserves better than the pantry line.', 'Get offer'],
  ['Warmloop', 'carousel', 5, null, 2, 'Delivery vs packed lunch', 'Delivery vs your own lunch: same hunger, very different bill at the end of the month.', 'Learn more'],
  ['Warmloop', 'image', 3, null, 1, 'What is your lunch costing you?', 'What did you spend on ordering in last week? Most of us never check the app.', 'Learn more'],
  ['Steelpod', 'image', 141, null, 5, 'Steel vs plastic', 'Steel vs plastic: one keeps last week\'s curry smell, the other rinses clean. Unlike other brands, ours has no plastic tray.', 'Shop now'],
  ['Steelpod', 'carousel', 88, null, 4, 'Rated by 12,000 customers', '12,000 customers rated our leak-proof steel lid. Read what they say about the warranty.', 'Shop now'],
  ['Steelpod', 'video', 52, null, 3, 'See what a drop does', 'See what happens when a full box falls off a truck. Steel, no leak, still hot on site.', 'Learn more'],
  ['Steelpod', 'image', 33, 4, 1, 'Buy one, gift one', 'Buy one steel lunchbox, get a free gift lid. Limited time.', 'Get offer'],
  ['Steelpod', 'image', 4, null, 1, 'Still eating from plastic?', 'Still eating hot food out of plastic? Stop settling for a box that stains.', 'Shop now'],
  ['Tiffora', 'ugc', 118, null, 7, 'My mother packed this', 'My mother still packs my lunch, two cities away. I started Tiffora so home food could arrive hot.', 'Learn more'],
  ['Tiffora', 'video', 83, null, 4, 'Why we started', 'We started this at our kitchen table, because home food deserves better than a cold box.', 'Learn more'],
  ['Tiffora', 'image', 62, null, 3, 'Loved by 8,000 families', '8,000 families trust us with home food. "Tastes like it just left the kitchen", says one of them.', 'Shop now'],
  ['Tiffora', 'image', 40, 21, 1, 'Festive sale', 'Festive sale: free shipping on every family pack. Use code HOME.', 'Get offer'],
  ['Tiffora', 'carousel', 6, null, 2, 'Is it really home food if it is cold?', 'Is it really home food if you eat it cold? We think mom would disagree.', 'Shop now'],
  ['Lunchcraft', 'video', 109, null, 5, 'No more 4 pm slump', 'After 21 days of fresh, high protein lunches, no more 4 pm slump. Energy that lasts the meeting.', 'Shop now'],
  ['Lunchcraft', 'ugc', 77, null, 4, 'I finally eat what I plan', 'I went from oily takeaway to the healthy lunch I planned, and finally kept it up for a month.', 'Shop now'],
  ['Lunchcraft', 'image', 58, null, 2, 'Fresh vs reheated twice', 'Fresh vs reheated twice: compared with takeaway, a packed lunch is less oily and more protein.', 'Learn more'],
  ['Lunchcraft', 'carousel', 36, null, 2, 'Three lunches, one box', 'Here\'s how to pack a healthy week in three steps: protein, grain, something fresh.', 'Learn more'],
  ['Lunchcraft', 'image', 24, 6, 1, 'Did you know?', 'Did you know most takeaway lunches are oily enough to need two napkins? Eat fresh.', 'Learn more'],
  ['Heatly', 'video', 102, null, 5, 'Hot food on the road', 'Watch this driver heat lunch in a truck. Just plug it in to the car socket, anywhere on the road.', 'Shop now'],
  ['Heatly', 'ugc', 69, null, 3, 'Cold lunch on site, never again', 'Never again a cold lunch on site. After 6 weeks the whole crew went from biscuits to hot meals.', 'Shop now'],
  ['Heatly', 'image', 47, null, 3, 'Trusted by site teams', 'Trusted by 900 people who eat on the road. Rated for car, train and site sockets.', 'Shop now'],
  ['Heatly', 'image', 38, null, 2, 'Why do pantries have one microwave?', 'Why do forty people share one microwave? What if your desk had its own?', 'Learn more'],
  ['Heatly', 'carousel', 2, null, 1, 'Car kit 15% off', '15% off the car kit for anyone who eats lunch on the road.', 'Get offer'],
]

interface Own {
  name: string; campaign: string; headline: string; body: string
  launched: number; ended?: number; daily: number
  /** cost per 1,000 impressions, starting click rate, click-to-purchase rate */
  cpm: number; ctr: number; cvr: number
  /** daily loss of click rate once the audience has seen it */
  decay?: number
  hook?: number; hold?: number
}
const OWN: Own[] = [
  { name: 'Desk plug-in demo', campaign: 'Prospecting', headline: 'Pack it. Plug it in. Eat.', body: 'Watch how it works: pack lunch, plug it in at your desk, skip the microwave.', launched: 58, daily: 5200, cpm: 212, ctr: 0.0172, cvr: 0.0305, hook: 0.36, hold: 0.31 },
  { name: 'Microwave line creator', campaign: 'Prospecting', headline: 'The queue is not lunch', body: 'Tired of the microwave queue eating your lunch break? Same. This sits on my desk.', launched: 51, daily: 4300, cpm: 198, ctr: 0.0214, cvr: 0.0262, decay: 0.021, hook: 0.41, hold: 0.27 },
  { name: 'Home dal video', campaign: 'Prospecting', headline: 'Finally, home food at work', body: 'Finally, dal that tastes like home, eaten at work. No more canteen.', launched: 47, daily: 3600, cpm: 205, ctr: 0.0151, cvr: 0.0282, hook: 0.31, hold: 0.33 },
  { name: 'Free bag offer', campaign: 'Retargeting', headline: 'Free insulated bag', body: 'Free gift this month: an insulated bag with every steel lunchbox. Limited time.', launched: 39, daily: 2700, cpm: 296, ctr: 0.0226, cvr: 0.0287 },
  { name: 'Delivery bill question', campaign: 'Prospecting', headline: 'What did lunch cost last month?', body: 'What did you spend on delivery last month? Your own kitchen already made lunch.', launched: 33, daily: 3100, cpm: 224, ctr: 0.0118, cvr: 0.0149 },
  { name: 'Warranty facts', campaign: 'Retargeting', headline: 'Rated for the daily commute', body: 'Food-grade steel, leak-locked lid, 12-month warranty. See why reviews mention the lid first.', launched: 44, daily: 1900, cpm: 281, ctr: 0.0136, cvr: 0.0262 },
  { name: 'Takeaway pain carousel', campaign: 'Prospecting', headline: 'Sick of oily takeaway?', body: 'Sick of oily lunches that end your afternoon at 3 pm? Bring the healthy one you planned.', launched: 28, daily: 2400, cpm: 231, ctr: 0.0104, cvr: 0.0171 },
  { name: 'Steel close-up', campaign: 'Prospecting', headline: 'Stop reheating in plastic', body: 'Stop reheating lunch in plastic. Food-grade steel, from lid to base.', launched: 26, daily: 1700, cpm: 219, ctr: 0.0139, cvr: 0.0216 },
  { name: 'Canteen comparison', campaign: 'Prospecting', headline: 'Canteen vs home', body: 'Canteen vs home food: one is on a rota, the other is your family recipe.', launched: 21, daily: 1500, cpm: 208, ctr: 0.0147, cvr: 0.0241 },
  { name: 'Launch price image', campaign: 'Retargeting', headline: '10% off launch week', body: '10% off for launch week. Skip the pantry microwave for good.', launched: 57, ended: 31, daily: 2200, cpm: 262, ctr: 0.0187, cvr: 0.0233 },
  { name: 'Desk setup result', campaign: 'Prospecting', headline: 'No more pantry line', body: 'No more pantry line. After 3 weeks, lunch at my desk is the calm part of the day.', launched: 4, daily: 260, cpm: 210, ctr: 0.0164, cvr: 0.026, hook: 0.33, hold: 0.3 },
]

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function demoPerformance(today: string): ImportedDay[] {
  const rnd = random(2027)
  const jitter = (spread: number) => 1 + (rnd() + rnd() - 1) * spread
  const poisson = (mean: number) => {
    let k = 0
    for (let p = rnd(), limit = Math.exp(-mean); p > limit; p *= rnd()) k++
    return k
  }
  return OWN.flatMap((ad, i) => {
    const days: ImportedDay[] = []
    for (let ago = ad.launched; ago >= (ad.ended ?? 1); ago--) {
      const age = ad.launched - ago
      const tired = ad.decay ? Math.exp(-ad.decay * Math.max(0, age - 10)) : 1
      const spend = Math.round(ad.daily * jitter(0.3))
      const impressions = Math.round((spend / (ad.cpm * jitter(0.15))) * 1000)
      const clicks = Math.round(impressions * ad.ctr * tired * jitter(0.18))
      const purchases = poisson(clicks * ad.cvr)
      const plays3s = ad.hook ? Math.round(impressions * ad.hook * jitter(0.1)) : 0
      days.push({
        adId: `demo-${i}`, adName: ad.name, campaign: ad.campaign, headline: ad.headline, body: ad.body, date: addDays(today, -ago),
        spend, impressions, reach: Math.round(impressions / (1.15 + age * 0.008)), clicks, purchases, revenue: purchases * DEMO_BRAND.price,
        plays3s, thruplays: Math.round(plays3s * (ad.hold ?? 0) * jitter(0.1)),
      })
    }
    return days
  })
}

export async function seedDemo(db: Db, ws: string, today: string): Promise<void> {
  await db.run('UPDATE workspaces SET brand = $1::jsonb WHERE id = $2', JSON.stringify(DEMO_BRAND), ws)
  for (const [name, palette] of Object.entries(RIVALS)) {
    const id = uid()
    await db.run('INSERT INTO competitors (id, ws, name, handle, country, palette) VALUES ($1, $2, $3, $4, $5, $6::jsonb)', id, ws, name, demoHandle(name), 'IE', JSON.stringify(palette))
    await upsertLibrary(db, ws, DEMO_BRAND, id, LIBRARY.filter((r) => r[0] === name).map(([, format, start, end, variants, headline, body, cta], i) => ({
      externalId: `demo-${i}`, headline, body, cta, format, variants, startedOn: addDays(today, -start), endedOn: end === null ? null : addDays(today, -end), snapshotUrl: null,
    })))
    await upsertReels(db, ws, DEMO_BRAND, id, demoReels(name, today))
  }
  await db.run("UPDATE library_ads SET saved = true, note = 'Opens on the wait, not the product. Try with our desk shot.' WHERE ws = $1 AND headline = 'Skip the queue'", ws)
  await db.run("UPDATE library_ads SET saved = true WHERE ws = $1 AND headline IN ('My mother packed this', 'Hot food on the road')", ws)
  await upsertPerformance(db, ws, DEMO_BRAND, demoPerformance(today))
}
