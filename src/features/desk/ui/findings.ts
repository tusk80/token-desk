import type { DepthResult, Desk, FlowResult } from '../data-access/desk-api'
import { pct, short, usd } from './format'

export type Segment = 'overview' | 'pools' | 'flow' | 'team'
// warn: act on it; unknown: we couldn't tell; info: worth knowing; ok: checked and fine.
export type Tone = 'warn' | 'unknown' | 'info' | 'ok'
export interface Finding {
  tone: Tone
  text: string
  label?: string // short form for the home cards
  go?: Segment // where the detail lives
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const RANK: Record<Tone, number> = { warn: 0, unknown: 1, info: 2, ok: 3 }
export const byTone = (a: Finding, b: Finding) => RANK[a.tone] - RANK[b.tone]

// What the desk call alone says: enough for the home cards, without reading trades.
export function deskFindings(desk: Desk): Finding[] {
  const out: Finding[] = []
  const g = desk.gaps
  if (desk.pools) {
    if (!g?.reference)
      out.push({
        go: 'pools',
        label: 'Prices not comparable now',
        text: 'No pool with $5K+ traded in the last hour, so pool prices can’t be compared right now',
        tone: 'unknown',
      })
    else if (g.gaps.length)
      out.push({
        go: 'pools',
        label: `${plural(g.gaps.length, 'pool', 'pools')} off price`,
        text: `${g.gaps.length} of ${g.compared} active pools are 1% or more off the main pool (${g.reference.name})`,
        tone: 'warn',
      })
    else
      out.push({
        go: 'pools',
        label: 'Pools agree on price',
        text: `All ${g.compared} active pools agree on the price, within 1% of ${g.reference.name}`,
        tone: 'ok',
      })
  }
  const c = desk.chain
  if (c) {
    out.push(
      c.mintAuthority
        ? {
            go: 'team',
            label: 'Can print more',
            text: `Wallet ${short(c.mintAuthority)} can still print more`,
            tone: 'warn',
          }
        : { go: 'team', label: 'Supply fixed', text: 'Nobody can print more: supply is fixed', tone: 'ok' },
      c.freezeAuthority
        ? {
            go: 'team',
            label: 'Can freeze',
            text: `Wallet ${short(c.freezeAuthority)} can freeze holders`,
            tone: 'warn',
          }
        : { go: 'team', label: 'No freeze', text: 'Nobody can freeze holders', tone: 'ok' },
    )
  }
  return out
}

// Trade counts from CoinGecko's pool stats: counts, not dollars, so it says "more sells", never "net selling".
export function tradeMix(desk: Desk): Finding | null {
  let buys = 0
  let sells = 0
  for (const p of desk.pools ?? []) {
    buys += p.buys1h
    sells += p.sells1h
  }
  if (!buys && !sells) return null
  const text = `${plural(sells, 'sell', 'sells')} and ${plural(buys, 'buy', 'buys')} across the pools in the last hour`
  if (sells > buys) return { go: 'pools', label: 'More sells than buys, 1h', text, tone: 'warn' }
  return {
    go: 'pools',
    label: buys > sells ? 'More buys than sells, 1h' : 'As many sells as buys, 1h',
    text,
    tone: 'info',
  }
}

export function flowFindings(flow: FlowResult): Finding[] {
  const out: Finding[] = []
  const net = flow.boughtUsd - flow.soldUsd
  out.push(
    net < 0
      ? { go: 'flow', text: `Net selling of ${usd(-net)} in the latest trades`, tone: 'warn' }
      : { go: 'flow', text: `Net buying of ${usd(net)} in the latest trades`, tone: 'ok' },
  )
  const top = flow.topSellers[0]
  if (top)
    out.push({
      go: 'flow',
      text: `Biggest seller ${short(top.wallet)} sold ${usd(top.soldUsd - top.boughtUsd)} net${top.sliced ? ', in slices' : ''}`,
      tone: top.sliced ? 'warn' : 'info',
    })
  const w = flow.washEvidence
  if (w.roundTrippers.length) {
    const share = w.totalUsd ? (w.roundTripUsd / w.totalUsd) * 100 : 0
    const wallets = new Set(w.roundTrippers.map((r) => r.wallet)).size
    out.push({
      go: 'flow',
      text: `${usd(w.roundTripUsd)} (${pct(share, 0)}) of the volume is round trips: ${plural(wallets, 'wallet', 'wallets')} bought and sold back to flat`,
      tone: 'warn',
    })
  } else
    out.push({
      go: 'flow',
      text: 'No round-trip volume: no wallet bought and sold back to flat in one pool',
      tone: 'ok',
    })
  if (w.sameBlockWallets.length)
    out.push({
      go: 'flow',
      text: `${plural(w.sameBlockWallets.length, 'wallet', 'wallets')} bought and sold in one pool in the same block: bots`,
      tone: 'warn',
    })
  if (w.anomalous.trades)
    out.push({
      go: 'flow',
      text: `CoinGecko marks ${plural(w.anomalous.trades, 'trade', 'trades')} (${usd(w.anomalous.usd)}) as anomalous`,
      tone: 'warn',
    })
  if (flow.failedPools.length)
    out.push({
      go: 'flow',
      text: `${plural(flow.failedPools.length, 'busy pool', 'busy pools')} didn’t answer, so their trades are missing`,
      tone: 'unknown',
    })
  return out
}

export function depthFindings(depth: DepthResult): Finding[] {
  if (depth.note) return [{ go: 'flow', text: depth.note, tone: 'info' }]
  const out: Finding[] = []
  const failed = depth.points.filter((p) => p.status === 'failed').length
  if (failed)
    out.push({
      go: 'flow',
      text: `Jupiter didn’t answer ${failed} of ${depth.points.length} trade-cost quotes`,
      tone: 'unknown',
    })
  const p = depth.points.find((x) => x.side === 'sell' && x.sizeUsd === 10_000)
  if (p?.status === 'no route') out.push({ go: 'flow', text: 'No route to sell $10K', tone: 'warn' })
  else if (p?.status === 'ok' && p.costPct != null)
    out.push({
      go: 'flow',
      text: `Selling $10K loses ${p.costPct < 0.05 ? 'under 0.1%' : pct(p.costPct)} to price impact`,
      tone: 'info',
    })
  return out
}
