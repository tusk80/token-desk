import Ionicons from '@expo/vector-icons/Ionicons'
import type { UseQueryResult } from '@tanstack/react-query'
import { Tabs } from 'heroui-native/tabs'
import { useState, type ReactElement } from 'react'
import { Linking, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import {
  busiestPools,
  useDepth,
  useDesk,
  useFlow,
  type Desk,
  type DepthResult,
  type FlowResult,
} from '@/features/desk/data-access/desk-api'
import { useWatchlist } from '@/features/desk/data-access/watchlist'
import { DeskFeatureTeam, TeamActionBar, useTeam } from '@/features/desk/desk-feature-team'
import {
  CoinGeckoLink,
  FindingRow,
  INK,
  Line,
  Loading,
  Muted,
  Panel,
  Problem,
  SUB,
  SURFACE,
  TokenLogo,
} from '@/features/desk/ui/desk-ui'
import {
  byTone,
  depthFindings,
  deskFindings,
  flowFindings,
  type Finding,
  type Segment,
} from '@/features/desk/ui/findings'
import {
  Chart,
  costLabel,
  CostChart,
  GapChart,
  Ring,
  ShareBar,
  SplitBar,
  StackBar,
  Swatch,
  useChartColors,
} from '@/features/desk/ui/desk-ui-charts'
import { ago, pct, price, short, span, usd } from '@/features/desk/ui/format'
import { useTheme } from '@/features/shell/data-access/use-theme'

const solscan = (a: string) => Linking.openURL(`https://solscan.io/account/${a}`)
const gecko = (pool: string) => Linking.openURL(`https://www.geckoterminal.com/solana/pools/${pool}`)

const SEGMENTS: [Segment, string][] = [
  ['overview', 'Overview'],
  ['pools', 'Pools'],
  ['flow', 'Flow'],
  ['team', 'Team'],
]

type Flow = UseQueryResult<FlowResult, Error>
type Depth = UseQueryResult<DepthResult, Error>

export function DeskFeatureToken({ mint }: { mint: string }) {
  const desk = useDesk(mint)
  const pools = busiestPools(desk.data?.pools)
  const flow = useFlow(mint, pools)
  const depth = useDepth(mint)
  const refreshing = desk.isRefetching || flow.isRefetching || depth.isRefetching
  const refresh = (
    <RefreshControl
      onRefresh={() => void Promise.all([desk.refetch(), flow.refetch(), depth.refetch()])}
      refreshing={refreshing}
    />
  )

  if (!desk.data)
    return (
      <ScrollView
        className="flex-1 bg-white dark:bg-black"
        contentContainerClassName="gap-4 p-4"
        refreshControl={refresh}
      >
        {desk.isError ? (
          <Problem text={desk.error.message} />
        ) : (
          <>
            <Loading />
            <Loading />
            <Loading />
          </>
        )}
      </ScrollView>
    )

  return (
    <Loaded
      depth={depth}
      desk={desk.data}
      error={desk.isError ? desk.error.message : null}
      flow={flow}
      hasPools={pools.length > 0}
      refresh={refresh}
    />
  )
}

// Fixed header and view switcher, one scrolling view, and the team's action bar when signed in.
function Loaded({
  depth,
  desk,
  error,
  flow,
  hasPools,
  refresh,
}: {
  depth: Depth
  desk: Desk
  error: string | null
  flow: Flow
  hasPools: boolean
  refresh: ReactElement<typeof RefreshControl>
}) {
  const team = useTeam(desk)
  const [segment, setSegment] = useState<Segment>('overview')
  return (
    <View className="flex-1 bg-white dark:bg-black">
      <Header desk={desk} />
      <View className="px-4 pb-2">
        <Tabs onValueChange={(v) => setSegment(v as Segment)} value={segment}>
          <Tabs.List className="self-stretch">
            <Tabs.Indicator />
            {SEGMENTS.map(([value, label]) => (
              <Tabs.Trigger className="min-h-11 flex-1 px-1" key={value} value={value}>
                {({ isSelected }) => (
                  <Tabs.Label
                    className={isSelected ? 'text-sm font-semibold' : 'text-sm text-neutral-600 dark:text-neutral-400'}
                  >
                    {label}
                  </Tabs.Label>
                )}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs>
      </View>
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-4 pb-8 pt-3"
        key={segment}
        refreshControl={refresh}
      >
        {error ? <Problem text={error} /> : null}
        {segment === 'overview' ? (
          <Overview depth={depth} desk={desk} flow={flow} go={setSegment} hasPools={hasPools} />
        ) : segment === 'pools' ? (
          <Pools desk={desk} />
        ) : segment === 'flow' ? (
          <FlowSegment depth={depth} flow={flow} hasPools={hasPools} />
        ) : (
          <>
            <Panel title="Team mode">
              <DeskFeatureTeam desk={desk} team={team} />
            </Panel>
            <Switches desk={desk} />
          </>
        )}
        <View className="items-center">
          <CoinGeckoLink />
          <Text className={`text-xs ${SUB}`}>Updated {ago(desk.at)} · pull down to refresh</Text>
        </View>
      </ScrollView>
      <TeamActionBar desk={desk} team={team} />
    </View>
  )
}

function Header({ desk }: { desk: Desk }) {
  const { token } = desk
  const watch = useWatchlist()
  const { tintColor } = useTheme()
  const watched = watch.isWatched(token.mint)
  return (
    <View className="flex-row items-center gap-3 pb-3 pl-4 pr-2 pt-1">
      <TokenLogo size={40} uri={token.image} />
      <View className="flex-1">
        <Text className={`text-xl font-bold ${INK}`} numberOfLines={1}>
          {token.symbol || token.name}
        </Text>
        <Text className={`text-sm ${SUB}`} numberOfLines={1}>
          {token.name}
        </Text>
      </View>
      <Text accessibilityLabel={`Price ${price(token.priceUsd)}`} className={`text-xl font-semibold ${INK}`}>
        {price(token.priceUsd)}
      </Text>
      <Pressable
        accessibilityLabel={watched ? 'Stop watching this token' : 'Watch this token'}
        accessibilityRole="button"
        className="h-11 w-11 items-center justify-center"
        onPress={() =>
          watched
            ? watch.remove(token.mint)
            : watch.add({ mint: token.mint, name: token.name, symbol: token.symbol, image: token.image })
        }
      >
        <Ionicons color={tintColor} name={watched ? 'star' : 'star-outline'} size={24} />
      </Pressable>
    </View>
  )
}

function Overview({
  depth,
  desk,
  flow,
  go,
  hasPools,
}: {
  depth: Depth
  desk: Desk
  flow: Flow
  go: (s: Segment) => void
  hasPools: boolean
}) {
  const items: Finding[] = [
    ...deskFindings(desk),
    ...(flow.data
      ? flowFindings(flow.data)
      : flow.isError
        ? [{ go: 'flow', text: `Couldn’t read the latest trades: ${flow.error.message}`, tone: 'unknown' } as const]
        : hasPools
          ? []
          : [{ text: 'No pools to read trades from', tone: 'unknown' } as const]),
    ...(depth.data
      ? depthFindings(depth.data)
      : depth.isError
        ? [{ go: 'flow', text: `Couldn’t get trade-cost quotes: ${depth.error.message}`, tone: 'unknown' } as const]
        : []),
    ...desk.notChecked.map((t) => ({ text: `Couldn’t check ${t}`, tone: 'unknown' }) as const),
  ]
  const loading = (flow.isPending && hasPools) || depth.isPending
  const attention = items.filter((f) => f.tone === 'warn')
  const unknown = items.filter((f) => f.tone === 'unknown')
  const fine = items.filter((f) => f.tone === 'info' || f.tone === 'ok').sort(byTone)
  const row = (f: Finding) => (
    <FindingRow finding={f} key={f.text} onGo={f.go && f.go !== 'overview' ? () => go(f.go!) : undefined} />
  )

  return (
    <>
      <KeyStats desk={desk} />
      <Panel title={attention.length ? `Needs attention · ${attention.length}` : 'Needs attention'}>
        {attention.map(row)}
        {!attention.length && !loading ? (
          <FindingRow finding={{ text: 'Nothing needs attention in what we could check.', tone: 'ok' }} />
        ) : null}
        {loading ? (
          <Muted>
            Still reading the latest trades and trade-cost quotes. What they show appears here when it’s in.
          </Muted>
        ) : null}
      </Panel>
      {unknown.length ? <Panel title="Couldn’t check">{unknown.map(row)}</Panel> : null}
      {fine.length ? <Panel title="Checked">{fine.map(row)}</Panel> : null}
    </>
  )
}

function Pools({ desk }: { desk: Desk }) {
  return (
    <>
      <PoolMoney desk={desk} />
      <Gaps desk={desk} />
    </>
  )
}

const MAX_POOLS = 8

function PoolMoney({ desk }: { desk: Desk }) {
  const k = useChartColors()
  const pools = desk.pools
  if (!pools)
    return (
      <Panel title="Money in pools">
        <Muted>Couldn’t load the pools.</Muted>
      </Panel>
    )
  const sorted = [...pools].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
  const shown = sorted.slice(0, MAX_POOLS)
  const restUsd = sorted.slice(MAX_POOLS).reduce((s, p) => s + (p.liquidityUsd ?? 0), 0)
  const total = shown.reduce((s, p) => s + (p.liquidityUsd ?? 0), 0) + restUsd
  // The main pool is the one the price gaps are measured against; without one, the deepest.
  const main = sorted.find((p) => p.address === desk.gaps?.reference?.address) ?? sorted[0]
  const color = (address: string, i: number) => (address === main?.address ? k.accent : k.grey[i % 2])
  const share = (v: number | null) => (v == null || !total ? '–' : pct((v / total) * 100, 0))
  const slices = [
    ...shown.map((p, i) => ({ color: color(p.address, i), value: p.liquidityUsd ?? 0 })),
    { color: k.line, value: restUsd },
  ]

  return (
    <Panel title="Money in pools">
      <View className="flex-row items-center gap-5">
        <Chart
          label={`${usd(total)} across ${pools.length} pools. ${shown
            .map((p) => `${p.name} on ${p.dex}: ${share(p.liquidityUsd)}`)
            .join(', ')}${restUsd ? `, smaller pools: ${share(restUsd)}` : ''}.`}
        >
          <Ring size={140} slices={slices} stroke={14} total={total}>
            {/* No pool reported its money: unknown, not $0. */}
            <Text className={`text-lg font-semibold ${INK}`}>
              {pools.some((p) => p.liquidityUsd != null) ? usd(total) : '–'}
            </Text>
            <Text className={`text-xs ${SUB}`}>in {pools.length} pools</Text>
          </Ring>
        </Chart>
        {main ? (
          <View className="flex-1 gap-1">
            <View className="flex-row items-center gap-1.5">
              <Swatch color={k.accent} round />
              <Text className={`text-xs ${SUB}`}>{desk.gaps?.reference ? 'Main pool' : 'Deepest pool'}</Text>
            </View>
            <Text className={`font-semibold ${INK}`}>{main.name}</Text>
            <Text className={`text-xs ${SUB}`}>{main.dex}</Text>
            <Text className={`text-2xl font-light ${INK}`}>{share(main.liquidityUsd)}</Text>
            <Text className={`text-xs ${SUB}`}>of the money in pools</Text>
          </View>
        ) : null}
      </View>
      <View>
        {shown.map((p, i) => (
          <Pressable
            accessibilityHint="Opens the pool on GeckoTerminal"
            accessibilityRole="button"
            className="min-h-11 flex-row items-center gap-3 py-1.5"
            key={p.address}
            onPress={() => gecko(p.address)}
          >
            <Swatch color={color(p.address, i)} />
            <View className="flex-1">
              <Text className={`text-sm ${INK}`} numberOfLines={1}>
                {p.name} <Text className={`text-xs ${SUB}`}>{p.dex}</Text>
              </Text>
              <Text className={`text-xs ${SUB}`}>
                {usd(p.volume24hUsd)} traded 24h · {p.buys1h + p.sells1h} trades last hour
              </Text>
            </View>
            <View className="items-end">
              <Text className={`text-sm font-semibold ${INK}`}>{usd(p.liquidityUsd)}</Text>
              <Text className={`text-xs ${SUB}`}>{share(p.liquidityUsd)}</Text>
            </View>
          </Pressable>
        ))}
        {sorted.length > shown.length ? (
          <View className="min-h-11 flex-row items-center gap-3 py-1.5">
            <Swatch color={k.line} />
            <Text className={`flex-1 text-sm ${SUB}`}>+{sorted.length - shown.length} smaller pools</Text>
            <View className="items-end">
              <Text className={`text-sm ${INK}`}>{usd(restUsd)}</Text>
              <Text className={`text-xs ${SUB}`}>{share(restUsd)}</Text>
            </View>
          </View>
        ) : null}
      </View>
      <Muted>Money in each pool, from CoinGecko. Tap a pool to open it on GeckoTerminal.</Muted>
    </Panel>
  )
}

const MAX_GAP_ROWS = 8

function Gaps({ desk }: { desk: Desk }) {
  const { gaps: g, pools } = desk
  if (!pools) return null
  const ref = g?.reference
  if (!g || !ref)
    return (
      <Panel title="Do the pools agree on price">
        <Muted>No pool with $5K+ traded in the last hour, so prices can’t be compared right now.</Muted>
      </Panel>
    )
  // Same rule as the server's priceGaps: priced, $5K+ in the pool, traded in the last hour.
  const live = pools.filter((p) => p.priceUsd != null && (p.liquidityUsd ?? 0) >= 5_000 && p.buys1h + p.sells1h > 0)
  const off = new Set(g.gaps.map((x) => x.address))
  const rows = live
    .map((p) => ({
      gap: p.address === ref.address ? 0 : (p.priceUsd! / ref.priceUsd - 1) * 100,
      label: `${p.name} · ${p.dex}`,
      main: p.address === ref.address,
      off: off.has(p.address),
    }))
    .sort((a, b) => Number(b.main) - Number(a.main) || Math.abs(b.gap) - Math.abs(a.gap))
  const shown = rows.slice(0, MAX_GAP_ROWS)
  const sign = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1)}%`

  return (
    <Panel title="Do the pools agree on price">
      <Text className={`text-sm leading-5 ${INK}`}>
        {g.gaps.length === 0
          ? `All ${g.compared} active pools agree on the price (within 1% of ${ref.name}).`
          : `${g.gaps.length} of ${g.compared} active pools are off the main pool (${ref.name}) by 1% or more. Bots arbitrage that gap, at your pools’ expense.`}
      </Text>
      <Chart
        label={`Price gap of each active pool against the main pool, ${ref.name}: ${shown
          .filter((r) => !r.main)
          .map((r) => `${r.label} ${sign(r.gap)}`)
          .join(', ')}.`}
      >
        <GapChart rows={shown} />
      </Chart>
      {rows.length > shown.length ? (
        <Muted>+{rows.length - shown.length} more active pools, all closer to the main pool’s price.</Muted>
      ) : null}
    </Panel>
  )
}

function FlowSegment({ depth, flow, hasPools }: { depth: Depth; flow: Flow; hasPools: boolean }) {
  return (
    <>
      <Panel title="Who is buying and selling">
        {flow.isPending && hasPools ? (
          <Loading />
        ) : flow.isError ? (
          <Problem text={flow.error.message} />
        ) : flow.data ? (
          <FlowView flow={flow.data} />
        ) : (
          <Muted>No pools to read trades from.</Muted>
        )}
      </Panel>
      <Panel title="How real is the volume">
        {flow.data ? (
          <Wash flow={flow.data} />
        ) : flow.isError ? (
          <Problem text={flow.error.message} />
        ) : hasPools ? (
          <Loading />
        ) : (
          <Muted>No pools to read trades from.</Muted>
        )}
      </Panel>
      <Panel title="What a big trade costs">
        {depth.isPending ? (
          <Loading />
        ) : depth.isError ? (
          <Problem text={depth.error.message} />
        ) : (
          <CostCard depth={depth.data} />
        )}
      </Panel>
    </>
  )
}

function FlowView({ flow }: { flow: FlowResult }) {
  const k = useChartColors()
  const net = flow.boughtUsd - flow.soldUsd
  const total = flow.boughtUsd + flow.soldUsd
  const sold = (w: FlowResult['topSellers'][number]) => w.soldUsd - w.boughtUsd
  const bought = (w: FlowResult['topBuyers'][number]) => w.boughtUsd - w.soldUsd
  // One scale for buyers and sellers, so bar lengths compare across both lists.
  const max = Math.max(1, ...flow.topSellers.map(sold), ...flow.topBuyers.map(bought))
  return (
    <View className="gap-3">
      <Text className={`text-2xl font-light ${INK}`}>
        {net >= 0 ? 'Net buying' : 'Net selling'} <Text className="font-semibold">{usd(Math.abs(net))}</Text>
      </Text>
      {total > 0 ? (
        <Chart
          label={`${flow.buyers} wallets bought ${usd(flow.boughtUsd)}, ${flow.sellers} wallets sold ${usd(flow.soldUsd)}.`}
        >
          <View className="gap-1.5">
            <View className="flex-row justify-between">
              <View>
                <Text className={`text-base font-semibold ${INK}`}>{usd(flow.boughtUsd)}</Text>
                <View className="flex-row items-center gap-1.5">
                  <Swatch color={k.buy} round />
                  <Text className={`text-xs ${SUB}`}>bought by {flow.buyers} wallets</Text>
                </View>
              </View>
              <View className="items-end">
                <Text className={`text-base font-semibold ${INK}`}>{usd(flow.soldUsd)}</Text>
                <View className="flex-row items-center gap-1.5">
                  <Text className={`text-xs ${SUB}`}>sold by {flow.sellers} wallets</Text>
                  <Swatch color={k.sell} round />
                </View>
              </View>
            </View>
            <SplitBar left={flow.boughtUsd} right={flow.soldUsd} />
          </View>
        </Chart>
      ) : (
        <Muted>No trades in these windows.</Muted>
      )}
      <Muted>
        From the latest trades of the {flow.windows.length} busiest pools:{' '}
        {flow.windows.map((w) => `${w.trades} trades over ${span(w.from, w.to)}`).join(', ')}.
        {flow.failedPools.length ? ` ${flow.failedPools.length} pool(s) didn’t answer.` : ''}
      </Muted>
      {flow.topSellers.length ? <SubTitle text="Biggest sellers" /> : null}
      {flow.topSellers.map((w) => (
        <WalletRow
          color={k.sell}
          key={w.wallet}
          note={`${w.sells} sells${w.sliced ? ', in slices' : ''}${w.boughtUsd ? `, bought ${usd(w.boughtUsd)} back` : ''}`}
          share={sold(w) / max}
          value={`-${usd(sold(w))}`}
          wallet={w.wallet}
        />
      ))}
      {flow.topBuyers.length ? <SubTitle text="Biggest buyers" /> : null}
      {flow.topBuyers.map((w) => (
        <WalletRow
          color={k.buy}
          key={w.wallet}
          note={`${w.buys} buys`}
          share={bought(w) / max}
          value={`+${usd(bought(w))}`}
          wallet={w.wallet}
        />
      ))}
    </View>
  )
}

function Wash({ flow }: { flow: FlowResult }) {
  const k = useChartColors()
  const w = flow.washEvidence
  const share = w.totalUsd ? (w.roundTripUsd / w.totalUsd) * 100 : 0
  const washers = new Set(w.roundTrippers.map((r) => r.wallet)).size
  // Round trips and arbitrage come from different wallets, so the three parts add up to the total.
  const parts = [
    {
      color: k.warn,
      label: 'Round trips',
      note: w.roundTrippers.length
        ? `${washers} wallets bought and sold back to flat in the same pool`
        : 'No wallet bought and sold back to flat in one pool',
      value: w.roundTripUsd,
    },
    {
      color: k.accent,
      label: 'Arbitrage',
      note: w.arbitrage.wallets
        ? `${w.arbitrage.wallets} wallets bought in one pool and sold in another: arbitrage bots keeping your pools level. Real trades, not fake volume.`
        : 'No wallet bought in one pool and sold in another',
      value: w.arbitrage.usd,
    },
    {
      color: k.grey[1],
      label: 'Everything else',
      note: 'Trades that fit neither pattern',
      value: Math.max(0, w.totalUsd - w.roundTripUsd - w.arbitrage.usd),
    },
  ]
  const of = (v: number) => pct((v / w.totalUsd) * 100, 0)
  if (!w.totalUsd) return <Muted>No trades in these windows to measure.</Muted>
  return (
    <View className="gap-3">
      <Text className={`text-2xl font-light ${INK}`}>
        <Text className="font-semibold">{pct(share, 0)}</Text> round trips
      </Text>
      <Chart
        label={`Of ${usd(w.totalUsd)} traded: ${parts.map((p) => `${p.label.toLowerCase()} ${usd(p.value)}, ${of(p.value)}`).join('; ')}.`}
      >
        <StackBar parts={parts} />
      </Chart>
      <Text className={`-mt-1 text-xs ${SUB}`}>of {usd(w.totalUsd)} traded in the same trades as above</Text>
      {parts.map((p) => (
        <View className="flex-row items-start gap-3" key={p.label}>
          <View className="pt-1.5">
            <Swatch color={p.color} />
          </View>
          <View className="flex-1">
            <View className="flex-row justify-between">
              <Text className={`text-sm font-semibold ${INK}`}>{p.label}</Text>
              <Text className={`text-sm ${INK}`}>
                {usd(p.value)} <Text className={`${SUB}`}>· {of(p.value)}</Text>
              </Text>
            </View>
            <Text className={`text-xs leading-4 ${SUB}`}>{p.note}</Text>
          </View>
        </View>
      ))}
      {w.roundTrippers.map((r) => (
        <WalletRow
          color={k.warn}
          key={`${r.wallet}${r.pool}`}
          note={`bought ${usd(r.boughtUsd)}, sold ${usd(r.soldUsd)} in ${r.buys + r.sells} trades`}
          share={(r.boughtUsd + r.soldUsd) / w.totalUsd}
          value={`${pct(r.netPct, 0)} net`}
          wallet={r.wallet}
        />
      ))}
      <Line
        good={w.sameBlockWallets.length === 0}
        text={
          w.sameBlockWallets.length
            ? `${w.sameBlockWallets.length} wallets bought and sold in the same pool in the same block: bots`
            : 'No wallet traded both ways in one pool in one block'
        }
      />
      {w.anomalous.trades ? (
        <Line
          good={false}
          text={`CoinGecko marks ${w.anomalous.trades} trades (${usd(w.anomalous.usd)}) as anomalous`}
        />
      ) : null}
      <Muted>
        Evidence from the same trades as above, not a score. Market makers churn like this on big tokens; on a small one
        it usually means volume bought to look busy.
      </Muted>
    </View>
  )
}

function CostCard({ depth }: { depth: DepthResult }) {
  const k = useChartColors()
  if (depth.note) return <Muted>{depth.note}</Muted>
  if (!depth.points.length) return <Muted>No quotes came back.</Muted>
  const sizes = [...new Set(depth.points.map((p) => p.sizeUsd))].sort((a, b) => a - b)
  const cell = (side: 'sell' | 'buy', s: number) => depth.points.find((p) => p.side === side && p.sizeUsd === s)
  return (
    <View className="gap-2">
      <View className="flex-row gap-5">
        <Legend color={k.sell} text="Selling loses" />
        <Legend color={k.buy} text="Buying loses" />
      </View>
      <Chart
        label={`Share of a trade lost to price impact, by size. ${sizes
          .map((s) => `${usd(s)}: selling ${costLabel(cell('sell', s))}, buying ${costLabel(cell('buy', s))}`)
          .join('. ')}.`}
      >
        <CostChart points={depth.points} />
      </Chart>
      <Muted>Price impact on the best route, from live Jupiter quotes, compared with a $100 trade.</Muted>
    </View>
  )
}

function Switches({ desk }: { desk: Desk }) {
  const c = desk.chain
  return (
    <Panel title="The token’s switches">
      {!c ? (
        <Muted>Couldn’t read the mint from the chain.</Muted>
      ) : (
        <>
          <Line
            good={!c.mintAuthority}
            text={
              c.mintAuthority
                ? `Wallet ${short(c.mintAuthority)} can still print more`
                : 'Nobody can print more: supply is fixed'
            }
          />
          <Line
            good={!c.freezeAuthority}
            text={
              c.freezeAuthority ? `Wallet ${short(c.freezeAuthority)} can freeze holders` : 'Nobody can freeze holders'
            }
          />
          <Muted>
            {c.program === 'token-2022'
              ? `Token-2022${c.extensions.length ? `: ${c.extensions.join(', ')}` : ''}`
              : 'Classic SPL token'}{' '}
            · source: Solana chain
          </Muted>
        </>
      )}
    </Panel>
  )
}

function WalletRow({
  color,
  note,
  share,
  value,
  wallet,
}: {
  color: string
  note: string
  share: number
  value: string
  wallet: string
}) {
  return (
    <Pressable
      accessibilityHint="Opens the wallet on Solscan"
      accessibilityLabel={`Wallet ${short(wallet)}, ${value}, ${note}`}
      accessibilityRole="button"
      className="min-h-11 justify-center gap-1.5 py-1"
      onPress={() => solscan(wallet)}
    >
      <View className="flex-row items-baseline gap-2">
        <Text className={`font-mono text-sm ${INK}`}>{short(wallet)}</Text>
        <Text className={`flex-1 text-xs ${SUB}`} numberOfLines={1}>
          {note}
        </Text>
        <Text className={`text-sm font-semibold ${INK}`}>{value}</Text>
      </View>
      <ShareBar color={color} share={share} />
    </Pressable>
  )
}

function KeyStats({ desk }: { desk: Desk }) {
  const k = useChartColors()
  const { token } = desk
  const top10 = token.holders?.top10Pct ?? null
  return (
    <View className={`flex-row items-center gap-5 p-4 ${SURFACE}`}>
      <Chart
        label={
          top10 == null
            ? 'Share held by the top 10 wallets: couldn’t check'
            : `The top 10 wallets hold ${pct(top10, 0)} of the supply`
        }
      >
        <Ring
          dashed={top10 == null}
          size={104}
          slices={top10 == null ? [] : [{ color: k.accent, value: top10 }]}
          stroke={8}
          total={100}
        >
          {top10 == null ? (
            <Text className={`text-center text-xs ${SUB}`}>{'top 10\ncouldn’t check'}</Text>
          ) : (
            <>
              <Text className={`text-xl font-semibold ${INK}`}>{pct(top10, 0)}</Text>
              <Text className={`text-xs ${SUB}`}>top 10 hold</Text>
            </>
          )}
        </Ring>
      </Chart>
      <View className="flex-1 gap-2">
        <StatRow label="Market cap" value={usd(token.marketCapUsd)} />
        <StatRow label="Money in pools" value={usd(token.liquidityUsd)} />
        <StatRow label="Traded 24h" value={usd(token.volume24hUsd)} />
        <StatRow label="Holders" value={token.holders?.count?.toLocaleString('en-US') ?? '–'} />
        <StatRow label="Pools" value={desk.pools ? String(desk.pools.length) : '–'} />
      </View>
    </View>
  )
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-baseline justify-between gap-2">
      <Text className={`text-xs ${SUB}`}>{label}</Text>
      <Text className={`text-sm font-semibold ${INK}`}>{value}</Text>
    </View>
  )
}

function Legend({ color, text }: { color: string; text: string }) {
  return (
    <View className="flex-row items-center gap-1.5">
      <Swatch color={color} round />
      <Text className={`text-xs ${SUB}`}>{text}</Text>
    </View>
  )
}

const SubTitle = ({ text }: { text: string }) => <Text className={`pt-1 text-sm font-semibold ${INK}`}>{text}</Text>
