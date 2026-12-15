import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { clusterStore } from '@/features/cluster/data-access/create-cluster-props'

// Types come from the server's engine so the app and the API can't drift apart (type-only: erased at build).
import type { DepthPoint, Flow, Gaps, Pool, TopHolder } from '../../../../server/src/engine'
import type {
  BuiltTx,
  ProposeAction,
  TeamVault,
  TokenLocks,
  VaultAction,
  VaultLookup,
  VaultProposal,
} from '../../../../server/src/vault-types'

export type {
  BuiltTx,
  DepthPoint,
  Flow,
  Gaps,
  Pool,
  ProposeAction,
  TeamVault,
  TokenLocks,
  VaultAction,
  VaultLookup,
  VaultProposal,
}

// The app holds no keys: every CoinGecko, Jupiter and RPC call goes through our servers, one per network.
const API_URLS = {
  'solana:devnet': process.env.EXPO_PUBLIC_DEVNET_API_URL,
  'solana:mainnet': process.env.EXPO_PUBLIC_API_URL,
}
export type ApiCluster = keyof typeof API_URLS
// The network picked in Settings, which offers only these two. Give `id` to map one read reactively.
export const apiCluster = (id = clusterStore.$clusterId.get()): ApiCluster =>
  id === 'solana:devnet' ? 'solana:devnet' : 'solana:mainnet'
export const apiUrl = () => API_URLS[apiCluster()]
// Solscan opens mainnet unless told otherwise.
export const solscanQuery = () => (apiCluster() === 'solana:devnet' ? '?cluster=devnet' : '')

export interface Desk {
  token: {
    mint: string
    name: string
    symbol: string
    image: string | null
    coingeckoId: string | null
    priceUsd: number | null
    marketCapUsd: number | null
    marketCapIsFdv?: boolean // CoinGecko had no market cap, so marketCapUsd is the FDV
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
    supply?: string // raw units; absent from servers older than the vault release
  } | null
  team: string[]
  pools: Pool[] | null
  gaps: Gaps | null
  topHolders?: TopHolder[] | null // null = couldn't check; absent from servers older than the holders release
  notChecked: string[]
  at: string
}

export type FlowResult = Flow & { failedPools: string[]; at: string }
export type DepthResult = { priceUsd?: number; points: DepthPoint[]; note?: string; at?: string }
export type ChartRange = '1d' | '7d' | '30d'
// t in seconds; prices in USD; volume in USD traded in that candle.
export type ChartPoint = { t: number; high: number; low: number; close: number; volume: number }
export type ChartResult = { points: ChartPoint[]; note?: string; at?: string }

// Carries the HTTP status, so a 4xx (not an address, unknown token) fails at once instead of being retried.
export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
const retry = (failures: number, e: Error) => failures < 2 && !(e instanceof ServerError && e.status < 500)

// `cluster`: which network's server; the one picked in Settings unless the caller knows better (alerts do).
export async function get<T>(path: string, init?: RequestInit, cluster = apiCluster()): Promise<T> {
  const base = API_URLS[cluster]
  if (!base) throw new Error(`No server set for ${cluster}. Copy .env.example to .env.`)
  let res: Response
  try {
    res = await fetch(`${base}${path}`, init)
  } catch {
    // The raw error names Java classes and our host; the reader only needs to know what to do.
    throw new Error('Can’t reach the Token Desk server. Check your internet connection, then pull down to try again.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new ServerError(body.error ?? `Server error ${res.status}`, res.status)
  return body as T
}

// The API builds the transaction; only the phone's wallet can sign it.
export const post = <T>(path: string, body: unknown) =>
  get<T>(path, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' })

// Right after a team action: skip the server's one-minute cache of the switches, or the desk shows the old holder.
export const refreshDesk = async (client: QueryClient, mint: string) =>
  client.setQueryData(['desk', mint], await get<Desk>(`/api/desk?mint=${mint}&fresh=1`))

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

// The main pool's price and volume from CoinGecko, cached a minute like the server.
export function useChart(mint: string, pool: string | undefined, range: ChartRange) {
  return useQuery({
    queryKey: ['chart', mint, pool, range],
    queryFn: () => get<ChartResult>(`/api/chart?mint=${mint}&pool=${pool}&range=${range}`),
    enabled: !!pool,
    retry,
    staleTime: 60_000,
  })
}

// The team's vault, if one holds this token or its switches. `wallet` adds the signed-in wallet to the search,
// so a team finds its own vault even when no public source names it as the token's team.
// `poll` is for an open desk, where votes from other phones should show up; home cards don't poll.
export function useVault(mint: string, wallet?: string | null, { poll = false } = {}) {
  const client = useQueryClient()
  const key = ['vault', mint, wallet ?? null]
  const path = `/api/vault?mint=${mint}${wallet ? `&wallet=${wallet}` : ''}`
  const query = useQuery({
    queryKey: key,
    queryFn: () => get<VaultLookup>(path),
    refetchInterval: poll ? 60_000 : false,
    retry,
    staleTime: 30_000,
  })
  // After this phone's own vault action: skip the server's short mint cache, so the change shows at once.
  const refreshNow = async () => client.setQueryData(key, await get<VaultLookup>(`${path}&fresh=1`))
  return Object.assign(query, { refreshNow })
}

// Streamflow and Jupiter Lock locks for the token. Locks change slowly: five minutes, like the server's cache.
export function useLocks(mint: string) {
  return useQuery({
    queryKey: ['locks', mint],
    queryFn: () => get<TokenLocks>(`/api/locks?mint=${mint}`),
    retry,
    staleTime: 300_000,
  })
}
