import type { DepthResult, Desk, FlowResult, Pool, TeamVault } from '../data-access/desk-api'
import { pct, plural, short, usd } from './format'
import { noticeText, vaultWeaknesses } from './vault-format'

export type Segment = 'overview' | 'pools' | 'flow' | 'team'
// warn: act on it; unknown: we couldn't tell; info: worth knowing; ok: checked and fine.
export type Tone = 'warn' | 'unknown' | 'info' | 'ok'
export interface Finding {
  tone: Tone
  text: string
  label?: string // short form for the home cards
  go?: Segment // where the detail lives
}

const RANK: Record<Tone, number> = { warn: 0, unknown: 1, info: 2, ok: 3 }
export const byTone = (a: Finding, b: Finding) => RANK[a.tone] - RANK[b.tone]

// CoinGecko lists a token's pools 20 to a page and the server reads the first page, the busiest by volume and
// money. A full page means there are likely more, so counts and totals say "top 20" instead of passing as all.
export const POOL_PAGE = 20

// One "money in pools" figure for every screen: the sum of the pools listed, which the reader can check pool by pool.
export function poolMoney(pools: Pool[] | null) {
  if (!pools) return null
  const priced = pools.filter((p) => p.liquidityUsd != null)
  return {
    usd: priced.length ? priced.reduce((s, p) => s + p.liquidityUsd!, 0) : null,
    count: pools.length,
    capped: pools.length >= POOL_PAGE,
  }
}

export const inPools = (m: { count: number; capped: boolean }) =>
  m.capped ? `in the top ${m.count} pools` : `in ${plural(m.count, 'pool', 'pools')}`

// Token-2022 settings that give someone power over holders or transfers. The server sends only their names,
// so the app can say the setting exists but not who controls it or how it is set.
const POWERS: Record<string, [label: string, text: string]> = {
  confidentialTransferMint: ['Hidden transfers', 'allows transfers with hidden amounts'],
  defaultAccountState: ['Frozen by default', 'can start new holders frozen'],
  interestBearingConfig: ['Interest-bearing', 'shows balances that grow with interest'],
  mintCloseAuthority: ['Mint can close', 'has a mint that can be closed'],
  nonTransferable: ['Can’t transfer', 'can’t be transferred'],
  pausableConfig: ['Can pause', 'can pause all transfers'],
  permanentDelegate: ['Permanent delegate', 'has a permanent delegate that can move or burn anyone’s tokens'],
  scaledUiAmountConfig: ['Scaled balances', 'shows balances scaled by a multiplier'],
  transferFeeConfig: ['Transfer fee', 'charges a fee on transfers'],
  transferHook: ['Transfer hook', 'runs a program on every transfer'],
}
// Labels and grouping only: no power over holders.
const HARMLESS = new Set([
  'metadataPointer',
  'tokenMetadata',
  'groupPointer',
  'groupMemberPointer',
  'tokenGroup',
  'tokenGroupMember',
])

export function extensionFindings(desk: Desk): Finding[] {
  return (desk.chain?.extensions ?? [])
    .filter((e) => !HARMLESS.has(e))
    .map((e) => {
      const [label, does] = POWERS[e] ?? [e, `has the Token-2022 setting “${e}”`]
      return {
        go: 'team',
        label,
        text: `The token ${does}. Couldn’t check who controls it or how it’s set`,
        tone: 'unknown',
      }
    })
}

// What the desk call alone says: enough for the home cards, without reading trades.
export function deskFindings(desk: Desk, vaults: TeamVault[] = []): Finding[] {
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
    else if (g.compared < 2)
      // One active pool has nothing to be compared with: that's not a pass.
      out.push({
        go: 'pools',
        label: 'One active pool',
        text: `Only one pool (${g.reference.name}) has $5K+ and traded in the last hour, so there’s no other price to compare`,
        tone: 'unknown',
      })
    else if (g.gaps.length)
      out.push({
        go: 'pools',
        label: `${plural(g.gaps.length, 'pool', 'pools')} off price`,
        text: `${g.gaps.length} of ${g.compared} active pools ${g.gaps.length === 1 ? 'is' : 'are'} 1% or more off the main pool (${g.reference.name})`,
        tone: 'warn',
      })
    else
      out.push({
        go: 'pools',
        label: 'Pools agree on price',
        text: `${g.compared === 2 ? 'Both' : `All ${g.compared}`} active pools agree on the price, within 1% of ${g.reference.name}`,
        tone: 'ok',
      })
  }
  out.push(...switchFindings(desk, vaults), ...extensionFindings(desk))
  return out
}

// Who can print more or freeze holders. A switch in the token's own team vault answers to its approvals and notice,
// as the vault card says, so it only warns when that vault is weak.
export function switchFindings(desk: Desk, vaults: TeamVault[] = []): Finding[] {
  const c = desk.chain
  if (!c) return []
  const one = (holder: string | null, can: string, label: string, none: Finding): Finding => {
    if (!holder) return none
    const v = vaults.find((x) => x.vault === holder)
    if (!v) return { go: 'team', label, text: `Wallet ${short(holder)} can ${can}`, tone: 'warn' }
    const weak = vaultWeaknesses(v)
    return weak.length
      ? {
          go: 'team',
          label,
          text: `The team vault ${short(holder)} can ${can}, but ${weak.join(' and ')}`,
          tone: 'warn',
        }
      : {
          go: 'team',
          label: `${label}: team vault`,
          text: `Only the team vault ${short(holder)} can ${can}, after ${v.threshold} of ${v.members.length} approvals and ${noticeText(v.noticeSec)} of notice`,
          tone: 'ok',
        }
  }
  return [
    one(c.mintAuthority, 'print more', 'Can print more', {
      go: 'team',
      label: 'Supply fixed',
      text: 'Nobody can print more: supply is fixed',
      tone: 'ok',
    }),
    one(c.freezeAuthority, 'freeze holders', 'Can freeze', {
      go: 'team',
      label: 'No freeze',
      text: 'Nobody can freeze holders',
      tone: 'ok',
    }),
  ]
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
