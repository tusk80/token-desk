// What changed on a token since the last check, in words a team acts on. Pure: no app state, only formatting helpers.
// Thresholds are deliberately loud-only: a phone that buzzes for every 2% move gets muted.

import { plural, price, usd } from '../ui/format'

export interface Snapshot {
  at: string
  priceUsd: number | null
  liquidityUsd: number | null
  pools: { address: string; name: string }[]
  offPools: { address: string; name: string; gapPct: number }[] // active pools 3%+ off the main one: alerts
  // For the brief, the desk's own 1% rule. null = prices couldn't be compared; undefined = saved by an older version.
  offCount?: number | null
  poolsCapped?: boolean // the pool list is CoinGecko's first page: "top 20", not all
  // The team vault's newest proposals, already in words. undefined = not checked this time: never compared.
  vault?: { index: string; status: string; text: string; readyAt: number | null }[]
  // undefined = the chain couldn't be read this time: never compared, never reported as a change
  mintAuthority?: string | null
  freezeAuthority?: string | null
}

export const PRICE_MOVE_PCT = 15
export const LIQUIDITY_DROP_PCT = 20
export const OFF_PRICE_PCT = 3

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
const change = (a: number, b: number) => (b / a - 1) * 100

export function compare(prev: Snapshot, next: Snapshot): string[] {
  const out: string[] = []

  for (const [key, label] of [
    ['mintAuthority', 'mint'],
    ['freezeAuthority', 'freeze'],
  ] as const) {
    const a = prev[key]
    const b = next[key]
    if (a === undefined || b === undefined || a === b) continue
    out.push(
      b ? `The ${label} switch is now held by ${short(b)}.` : `The ${label} switch was given up: nobody holds it now.`,
    )
  }

  // Snapshots saved before poolsCapped existed hold CoinGecko's token-wide figure, not the pool sum: not comparable.
  if (prev.poolsCapped !== undefined && prev.liquidityUsd && next.liquidityUsd != null) {
    const d = change(prev.liquidityUsd, next.liquidityUsd)
    if (d <= -LIQUIDITY_DROP_PCT)
      out.push(`Money in pools fell ${Math.round(-d)}%: ${usd(prev.liquidityUsd)} → ${usd(next.liquidityUsd)}.`)
  }

  if (prev.priceUsd && next.priceUsd != null) {
    const d = change(prev.priceUsd, next.priceUsd)
    if (Math.abs(d) >= PRICE_MOVE_PCT)
      out.push(`Price ${d > 0 ? 'up' : 'down'} ${Math.round(Math.abs(d))}% since the last check.`)
  }

  const known = new Set(prev.pools.map((p) => p.address))
  // On a full first page, pools drift in and out of the top 20, so "not seen before" doesn't mean new.
  const opened = prev.poolsCapped || next.poolsCapped ? [] : next.pools.filter((p) => !known.has(p.address))
  // A brand-new pool for your token is often a copycat or a scam pair; the team should know either way.
  if (opened.length)
    out.push(
      `${opened.length === 1 ? 'A new pool opened' : `${opened.length} new pools opened`}: ${opened.map((p) => p.name).join(', ')}.`,
    )

  // Team vault: a new proposal, an approval that starts the notice, and the end of it either way.
  if (prev.vault && next.vault) {
    const before = new Map(prev.vault.map((p) => [p.index, p]))
    for (const p of next.vault) {
      const was = before.get(p.index)
      if (!was && (p.status === 'active' || p.status === 'approved')) out.push(`The team proposed: ${p.text}.`)
      else if (was && was.status !== p.status) {
        if (p.status === 'approved')
          out.push(
            `Approved: ${p.text}. It can run${p.readyAt ? ` from ${new Date(p.readyAt * 1000).toLocaleString('en-GB', { day: 'numeric', hour: '2-digit', minute: '2-digit', month: 'short' })}` : ' after the notice'}.`,
          )
        else if (p.status === 'executed') out.push(`Done: ${p.text}.`)
        else if (p.status === 'rejected') out.push(`Stopped by the team: ${p.text}.`)
      }
    }
  }

  const wasOff = new Set(prev.offPools.map((p) => p.address))
  for (const p of next.offPools.filter((x) => !wasOff.has(x.address)))
    out.push(
      `${p.name} is ${p.gapPct > 0 ? '+' : ''}${p.gapPct.toFixed(1)}% off the main pool: arbitrage bots trade against it.`,
    )

  return out
}

// The once-a-day summary: the reason to open the app every morning.
// Same numbers and the same 1% rule as the desk, so the notification never contradicts the app.
export function brief(prev: Snapshot | undefined, next: Snapshot): string {
  const parts: string[] = []
  if (next.priceUsd != null) {
    const d = prev?.priceUsd ? change(prev.priceUsd, next.priceUsd) : null
    parts.push(`price ${price(next.priceUsd)}${d == null ? '' : ` (${d >= 0 ? '+' : ''}${d.toFixed(1)}%)`}`)
  }
  const pools = next.poolsCapped ? `the top ${next.pools.length} pools` : plural(next.pools.length, 'pool', 'pools')
  parts.push(next.liquidityUsd != null ? `${usd(next.liquidityUsd)} in ${pools}` : pools)
  const off = next.offCount
  parts.push(off == null ? 'prices not compared' : off ? `${off} off price` : 'all within 1% of the main pool')
  const pending = next.vault?.filter((p) => p.status === 'active' || p.status === 'approved').length ?? 0
  if (pending) parts.push(`${pending} team ${pending === 1 ? 'move' : 'moves'} pending`)
  return parts.join(' · ')
}
