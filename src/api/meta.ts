import type { ImportedDay } from '../core/csv.ts'
import { reelKey, type ReelInput } from '../core/reels.ts'
import type { Format } from '../core/types.ts'

export class MetaError extends Error {
  constructor(message: string, public retryable: boolean, public missing = false) { super(message) }
}

export interface MetaConfig { token: string; adAccountId?: string; igUserId?: string; version: string; fetch?: typeof fetch; base?: string }

export interface ArchivedAd {
  externalId: string; headline: string; body: string; format: Format
  startedOn: string; endedOn: string | null; variants: number; snapshotUrl: string | null
}

// Graph error codes for throttling and temporary faults.
const RETRYABLE = new Set([1, 2, 4, 17, 32, 341, 613, 80000, 80003, 80004])

/** Thin client for the three Graph endpoints this app reads. It never writes to an ad account. */
export class MetaClient {
  private base: string
  constructor(private cfg: MetaConfig) { this.base = cfg.base ?? 'https://graph.facebook.com' }

  private async request(url: URL): Promise<Record<string, unknown>> {
    let res: Response
    try {
      res = await (this.cfg.fetch ?? fetch)(url, { headers: { Authorization: `Bearer ${this.cfg.token}` }, signal: AbortSignal.timeout(30_000) })
    } catch {
      throw new MetaError('Could not reach Meta.', true)
    }
    const json = await res.json().catch(() => null) as { error?: { message: string; code: number; error_subcode?: number } } | null
    if (!res.ok || !json || json.error) {
      const code = json?.error?.code ?? 0
      if (code === 190) throw new MetaError('Meta rejected the access token. Create a new one and update META_ACCESS_TOKEN.', false)
      throw new MetaError(`Meta: ${json?.error?.message ?? `HTTP ${res.status}`}`, RETRYABLE.has(code) || res.status >= 500, code === 110 || json?.error?.error_subcode === 2207013)
    }
    return json
  }

  /** The newest posts of a public Instagram business or creator account, reels only. Meta does not provide transcripts. */
  async reels(handle: string): Promise<ReelInput[]> {
    if (!this.cfg.igUserId) throw new MetaError('Set META_IG_USER_ID to read reels.', false)
    if (!/^[a-z0-9._]{1,30}$/i.test(handle)) throw new MetaError(`"${handle}" is not an Instagram handle.`, false, true)
    const url = new URL(`${this.base}/${this.cfg.version}/${this.cfg.igUserId}`)
    url.searchParams.set('fields', `business_discovery.username(${handle}){media.limit(50){id,caption,permalink,timestamp,media_product_type,view_count,like_count,comments_count}}`)
    const json = await this.request(url) as { business_discovery?: { media?: { data?: { id: string; caption?: string; permalink?: string; timestamp: string; media_product_type?: string; view_count?: number; like_count?: number; comments_count?: number }[] } } }
    return (json.business_discovery?.media?.data ?? []).filter((m) => m.media_product_type === 'REELS').map((m) => {
      const reel = { permalink: m.permalink ?? null, postedOn: m.timestamp.slice(0, 10), caption: m.caption ?? '', transcript: '', views: m.view_count ?? null, likes: m.like_count ?? null, comments: m.comments_count ?? null }
      return { ...reel, externalId: reelKey(reel) }
    })
  }

  private async *pages<T>(path: string, params: Record<string, string>, maxPages = 40): AsyncGenerator<T[]> {
    let url: URL | null = new URL(`${this.base}/${this.cfg.version}/${path}`)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
    for (let page = 0; url && page < maxPages; page++) {
      const json = await this.request(url) as { data?: T[]; paging?: { next?: string } }
      yield json.data ?? []
      url = json.paging?.next ? new URL(json.paging.next) : null
      // Follow Meta's cursor, but only on the same host, and keep the token out of the URL.
      if (url && url.origin !== new URL(this.base).origin) throw new MetaError('Meta returned an unexpected next page.', false)
      url?.searchParams.delete('access_token')
    }
  }

  /** Meta only returns ordinary commercial ads that reached the EU or UK. */
  async libraryAds(pageId: string, country: string): Promise<ArchivedAd[]> {
    const out = new Map<string, ArchivedAd>()
    for (const [mediaType, format] of [['IMAGE', 'image'], ['VIDEO', 'video']] as const) {
      const query = {
        ad_type: 'ALL', ad_active_status: 'ALL', media_type: mediaType, limit: '100',
        search_page_ids: JSON.stringify([pageId]), ad_reached_countries: JSON.stringify([country]),
        fields: 'id,ad_creative_bodies,ad_creative_link_titles,ad_delivery_start_time,ad_delivery_stop_time,ad_snapshot_url',
      }
      for await (const rows of this.pages<{
        id: string; ad_creative_bodies?: string[]; ad_creative_link_titles?: string[]
        ad_delivery_start_time?: string; ad_delivery_stop_time?: string; ad_snapshot_url?: string
      }>('ads_archive', query))
        for (const r of rows) {
          if (!r.ad_delivery_start_time) continue
          out.set(r.id, {
            externalId: r.id, format,
            headline: r.ad_creative_link_titles?.[0] ?? '', body: r.ad_creative_bodies?.[0] ?? '',
            startedOn: r.ad_delivery_start_time.slice(0, 10), endedOn: r.ad_delivery_stop_time?.slice(0, 10) ?? null,
            variants: Math.max(1, new Set(r.ad_creative_bodies ?? []).size),
            // The API puts the caller's token in this link, so store the public page instead.
            snapshotUrl: `https://www.facebook.com/ads/library/?id=${encodeURIComponent(r.id)}`,
          })
        }
    }
    return [...out.values()]
  }

  async insights(since: string, until: string): Promise<ImportedDay[]> {
    const account = this.cfg.adAccountId
    if (!account) throw new MetaError('Set META_AD_ACCOUNT_ID to read performance.', false)
    const act = account.startsWith('act_') ? account : `act_${account}`

    const copy = new Map<string, { title: string; body: string }>()
    for await (const rows of this.pages<{ id: string; creative?: { title?: string; body?: string } }>(`${act}/ads`, { fields: 'id,creative{title,body}', limit: '200' }))
      for (const r of rows) copy.set(r.id, { title: r.creative?.title ?? '', body: r.creative?.body ?? '' })

    type Stat = { action_type: string; value: string }
    const pick = (stats: Stat[] | undefined, ...types: string[]) => {
      // Several purchase types describe the same sale, so take the first present and never add them up.
      for (const t of types) { const hit = stats?.find((s) => s.action_type === t); if (hit) return Number(hit.value) || 0 }
      return 0
    }
    const PURCHASE = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase']
    const out: ImportedDay[] = []
    const query = {
      level: 'ad', time_increment: '1', limit: '500', time_range: JSON.stringify({ since, until }),
      fields: 'ad_id,ad_name,campaign_name,date_start,spend,impressions,reach,inline_link_clicks,actions,action_values,video_thruplay_watched_actions',
    }
    for await (const rows of this.pages<Record<string, string> & { actions?: Stat[]; action_values?: Stat[]; video_thruplay_watched_actions?: Stat[] }>(`${act}/insights`, query))
      for (const r of rows)
        out.push({
          adId: r.ad_id, adName: r.ad_name, campaign: r.campaign_name ?? '', date: r.date_start,
          headline: copy.get(r.ad_id)?.title ?? '', body: copy.get(r.ad_id)?.body ?? '',
          spend: Number(r.spend) || 0, impressions: Number(r.impressions) || 0, reach: Number(r.reach) || 0,
          clicks: Number(r.inline_link_clicks) || 0,
          purchases: pick(r.actions, ...PURCHASE), revenue: pick(r.action_values, ...PURCHASE),
          plays3s: pick(r.actions, 'video_view'), thruplays: pick(r.video_thruplay_watched_actions, 'video_view'),
        })
    return out
  }
}
