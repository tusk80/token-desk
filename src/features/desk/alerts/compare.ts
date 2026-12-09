// What changed on a token since the last check, in words a team acts on. Pure: no app imports.
// Thresholds are deliberately loud-only: a phone that buzzes for every 2% move gets muted.

export interface Snapshot {
  at: string
  priceUsd: number | null
  liquidityUsd: number | null
  pools: { address: string; name: string }[]
  offPools: { address: string; name: string; gapPct: number }[] // active pools 3%+ off the main one
  // undefined = the chain couldn't be read this time: never compared, never reported as a change
  mintAuthority?: string | null
  freezeAuthority?: string | null
}

export const PRICE_MOVE_PCT = 15
export const LIQUIDITY_DROP_PCT = 20
export const OFF_PRICE_PCT = 3

const usd = (n: number) =>
  n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`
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

  if (prev.liquidityUsd && next.liquidityUsd != null) {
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
  const opened = next.pools.filter((p) => !known.has(p.address))
  // A brand-new pool for your token is often a copycat or a scam pair; the team should know either way.
  if (opened.length)
    out.push(
      `${opened.length === 1 ? 'A new pool opened' : `${opened.length} new pools opened`}: ${opened.map((p) => p.name).join(', ')}.`,
    )

  const wasOff = new Set(prev.offPools.map((p) => p.address))
  for (const p of next.offPools.filter((x) => !wasOff.has(x.address)))
    out.push(
      `${p.name} is ${p.gapPct > 0 ? '+' : ''}${p.gapPct.toFixed(1)}% off the main pool: arbitrage bots will drain it.`,
    )

  return out
}

// The once-a-day summary: the reason to open the app every morning.
export function brief(prev: Snapshot | undefined, next: Snapshot): string {
  const parts: string[] = []
  if (next.priceUsd != null) {
    const d = prev?.priceUsd ? change(prev.priceUsd, next.priceUsd) : null
    parts.push(
      `price ${next.priceUsd >= 1 ? `$${next.priceUsd.toFixed(2)}` : `$${next.priceUsd.toPrecision(3)}`}${d == null ? '' : ` (${d >= 0 ? '+' : ''}${d.toFixed(1)}%)`}`,
    )
  }
  if (next.liquidityUsd != null) parts.push(`${usd(next.liquidityUsd)} in pools`)
  parts.push(
    `${next.pools.length} pools${next.offPools.length ? `, ${next.offPools.length} off price` : ', all in line'}`,
  )
  return parts.join(' · ')
}
