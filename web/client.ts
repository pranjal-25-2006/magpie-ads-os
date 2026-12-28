import { useCallback, useEffect, useRef, useState } from 'react'
import type { Action, AdReport, Cell, Changes, ElementRow, Fatigue, RivalTrend, ScoredLibraryAd, Totals } from '../src/core/analysis.ts'
import type { ScoredReel } from '../src/core/reels.ts'
import type { Check } from '../src/core/policy.ts'
import type { Brand, DayMetrics, OwnAd, VariantDraft } from '../src/core/types.ts'
import type { Competitor } from '../src/api/store.ts'
import type { Job } from '../src/api/jobs.ts'

export interface Me { email: string; demo: boolean; brand: Brand; writer: string | null; connections: { metaLibrary: boolean; metaAds: boolean; instagram?: boolean }; today: string }
export interface DayPoint { date: string; spend: number; purchases: number; cpa: number | null; roas: number | null; ctr: number | null }
export interface TodayData { days: number; ads: AdReport[]; actions: Action[]; now: Totals; previous: Totals; daily: DayPoint[]; dailyBefore: DayPoint[]; changes: Changes; rivals: RivalTrend[]; reels: ScoredReel[] }
export interface ReelsData { competitors: Competitor[]; reels: ScoredReel[] }
export interface LibraryData { competitors: Competitor[]; ads: ScoredLibraryAd[] }
export interface ResearchData { cells: Cell[]; gaps: Cell[]; proven: ScoredLibraryAd[]; saved: ScoredLibraryAd[] }
export interface PerformanceData { days: number; ads: AdReport[]; total: Totals; breakdown: Record<'hook' | 'angle' | 'format', ElementRow[]> }
export interface AdDetail { ad: OwnAd; daily: DayMetrics[]; fatigue: Fatigue | null }
export interface Variant extends VariantDraft { id: string; status: 'draft' | 'approved' | 'rejected'; checks: Check[] }
export interface Generation {
  id: string; hook: string; angle: string; audience: string; engine: string; created_at: string; variants: Variant[]
  evidence: { competitor: { id: string; label: string; days: number }[]; own: { id: string; label: string; verdict: string }[] }
}
export interface JobsData { jobs: Job[] }

export class ApiError extends Error { constructor(message: string, public status: number) { super(message) } }

/** The preview build swaps these two for in-browser versions. */
export const host = {
  request: (path: string, init: RequestInit): Promise<Response> => fetch(path, init),
  save: async (filename: string, data: Blob): Promise<void> => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(data)
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  },
  preview: false,
}

export async function send(method: string, path: string, body?: unknown): Promise<Response> {
  let res: Response
  try {
    res = await host.request(`/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0)
  }
  if (!res.ok) {
    const j = await res.json().catch(() => null) as { error?: string } | null
    throw new ApiError(j?.error ?? `The server answered ${res.status}.`, res.status)
  }
  return res
}
export const api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => (await send(method, path, body)).json() as Promise<T>

/** Loads a path and keeps showing the last answer while a newer one is on its way. */
export function useApi<T>(path: string | null) {
  const [state, set] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null })
  const latest = useRef(0)
  const reload = useCallback(async () => {
    if (!path) return
    const turn = ++latest.current
    try {
      const data = await api<T>('GET', path)
      if (turn === latest.current) set({ path, data, error: null })
    } catch (e) {
      if (turn === latest.current) set((s) => ({ ...s, path, error: (e as Error).message }))
    }
  }, [path])
  useEffect(() => { void reload() }, [reload])
  return { data: state.data, error: state.error, stale: state.path !== path, reload }
}
