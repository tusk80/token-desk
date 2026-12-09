import { useQuery } from '@tanstack/react-query'

// Types come from the server's engine so the app and the API can't drift apart (type-only: erased at build).
import type { DepthPoint, Flow, Gaps, Pool } from '../../../../server/src/engine'

export type { DepthPoint, Flow, Gaps, Pool }

// The app holds no keys: every CoinGecko, Jupiter and RPC call goes through our server.
const API_URL = process.env.EXPO_PUBLIC_API_URL

export interface Desk {
  token: {
    mint: string
    name: string
    symbol: string
    image: string | null
    coingeckoId: string | null
    priceUsd: number | null
    marketCapUsd: number | null
    liquidityUsd: number | null
    volume24hUsd: number | null
    holders: { count: number | null; top10Pct: number | null } | null
  }
  chain: {
    program: 'spl-token' | 'token-2022' | 'other'
    decimals: number
    mintAuthority: string | null
    freezeAuthority: string | null
    extensions: string[]
  } | null
  team: string[]
  pools: Pool[] | null
  gaps: Gaps | null
  notChecked: string[]
  at: string
}

export type FlowResult = Flow & { failedPools: string[]; at: string }
export type DepthResult = { priceUsd?: number; points: DepthPoint[]; note?: string; at?: string }

// Carries the HTTP status, so a 4xx (not an address, unknown token) fails at once instead of being retried.
class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
const retry = (failures: number, e: Error) => failures < 2 && !(e instanceof ServerError && e.status < 500)

export async function get<T>(path: string): Promise<T> {
  if (!API_URL) throw new Error('EXPO_PUBLIC_API_URL is not set. Copy .env.example to .env.')
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`)
  } catch {
    // The raw error names Java classes and our host; the reader only needs to know what to do.
    throw new Error('Can’t reach the Token Desk server. Check your internet connection, then pull down to try again.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new ServerError(body.error ?? `Server error ${res.status}`, res.status)
  return body as T
}

export function useDesk(mint: string) {
  return useQuery({
    queryKey: ['desk', mint],
    queryFn: () => get<Desk>(`/api/desk?mint=${mint}`),
    retry,
    staleTime: 60_000,
  })
}

// The three busiest pools by 24h volume: their latest trades are where the flow is.
export function busiestPools(pools: Pool[] | null | undefined): string[] {
  return [...(pools ?? [])]
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
    .slice(0, 3)
    .map((p) => p.address)
}

export function useFlow(mint: string, pools: string[]) {
  return useQuery({
    queryKey: ['flow', mint, pools],
    queryFn: () => get<FlowResult>(`/api/flow?mint=${mint}&pools=${pools.join(',')}`),
    enabled: pools.length > 0,
    retry,
    staleTime: 60_000,
  })
}

export function useDepth(mint: string) {
  return useQuery({
    queryKey: ['depth', mint],
    queryFn: () => get<DepthResult>(`/api/depth?mint=${mint}`),
    retry,
    staleTime: 60_000,
  })
}
