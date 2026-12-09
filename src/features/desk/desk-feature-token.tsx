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
  Stat,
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
  const { token } = desk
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
      <View className={`flex-row flex-wrap px-4 py-3 ${SURFACE}`}>
        <Stat label="Market cap" value={usd(token.marketCapUsd)} />
        <Stat label="Money in pools" value={usd(token.liquidityUsd)} />
        <Stat label="Traded 24h" value={usd(token.volume24hUsd)} />
        <Stat label="Holders" value={token.holders?.count?.toLocaleString('en-US') ?? '–'} />
        <Stat label="Top 10 hold" value={pct(token.holders?.top10Pct, 0)} />
        <Stat label="Pools" value={desk.pools ? String(desk.pools.length) : '–'} />
      </View>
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
  const pools = desk.pools
  const g = desk.gaps
  if (!pools)
    return (
      <Panel title="Pools">
        <Muted>Couldn’t load the pools.</Muted>
      </Panel>
    )
  const gapOf = new Map(g?.gaps.map((x) => [x.address, x.gapPct]))
  const shown = [...pools].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0)).slice(0, 8)
  return (
    <>
      <Panel title="Price across pools">
        {g?.reference ? (
          <Line
            good={g.gaps.length === 0}
            text={
              g.gaps.length === 0
                ? `All ${g.compared} active pools agree on the price (within 1% of ${g.reference.name}).`
                : `${g.gaps.length} of ${g.compared} active pools are off the main pool (${g.reference.name}) by 1% or more. Bots arbitrage that gap, at your pools’ expense.`
            }
          />
        ) : (
          <Muted>No pool with $5K+ traded in the last hour, so prices can’t be compared right now.</Muted>
        )}
      </Panel>
      <Panel title={`${pools.length} pools, deepest first`}>
        {shown.map((p, i) => {
          const gap = gapOf.get(p.address)
          return (
            <Pressable
              accessibilityHint="Opens the pool on GeckoTerminal"
              accessibilityRole="link"
              className={`min-h-11 flex-row items-center gap-3 active:opacity-60 ${i ? 'border-t border-neutral-200 pt-3 dark:border-neutral-800' : ''}`}
              key={p.address}
              onPress={() => gecko(p.address)}
            >
              <View className="flex-1 gap-0.5">
                <Text className={`font-medium ${INK}`}>
                  {p.name} <Text className={`text-xs font-normal ${SUB}`}>{p.dex}</Text>
                  {g?.reference?.address === p.address ? (
                    <Text className={`text-xs font-normal ${SUB}`}> · main pool</Text>
                  ) : null}
                </Text>
                <Text className={`text-xs ${SUB}`}>
                  {usd(p.liquidityUsd)} in pool · {usd(p.volume24hUsd)} traded 24h · {p.buys1h + p.sells1h} trades last
                  hour
                </Text>
              </View>
              {gap != null ? (
                <Text className="font-semibold text-amber-700 dark:text-amber-400">
                  {gap > 0 ? '+' : ''}
                  {gap.toFixed(1)}%
                </Text>
              ) : null}
            </Pressable>
          )
        })}
        {pools.length > shown.length ? <Muted>+{pools.length - shown.length} smaller pools</Muted> : null}
      </Panel>
    </>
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
          <DepthTable depth={depth.data} />
        )}
      </Panel>
    </>
  )
}

function FlowView({ flow }: { flow: FlowResult }) {
  const net = flow.boughtUsd - flow.soldUsd
  const total = flow.boughtUsd + flow.soldUsd
  return (
    <View className="gap-3">
      <View>
        <Text className={`text-sm ${SUB}`}>{net >= 0 ? 'Net buying' : 'Net selling'}</Text>
        <Text className={`text-3xl font-semibold ${INK}`}>{usd(Math.abs(net))}</Text>
      </View>
      {total > 0 ? (
        <View className="h-2 flex-row overflow-hidden rounded-full" importantForAccessibility="no-hide-descendants">
          <View className="bg-emerald-500" style={{ flex: flow.boughtUsd }} />
          <View className="bg-rose-500" style={{ flex: flow.soldUsd }} />
        </View>
      ) : null}
      <View className="flex-row justify-between gap-3">
        <Text className={`flex-1 text-sm ${INK}`}>
          {flow.buyers} wallets bought {usd(flow.boughtUsd)}
        </Text>
        <Text className={`flex-1 text-right text-sm ${INK}`}>
          {flow.sellers} sold {usd(flow.soldUsd)}
        </Text>
      </View>
      <Muted>
        From the latest trades of the {flow.windows.length} busiest pools:{' '}
        {flow.windows.map((w) => `${w.trades} trades over ${span(w.from, w.to)}`).join(', ')}.
        {flow.failedPools.length ? ` ${flow.failedPools.length} pool(s) didn’t answer.` : ''}
      </Muted>
      {flow.topSellers.length ? <Text className={`pt-2 text-sm font-semibold ${INK}`}>Biggest sellers</Text> : null}
      {flow.topSellers.map((w) => (
        <WalletRow
          key={w.wallet}
          note={`${w.sells} sells${w.sliced ? ', in slices' : ''}${w.boughtUsd ? `, bought ${usd(w.boughtUsd)} back` : ''}`}
          value={`-${usd(w.soldUsd - w.boughtUsd)}`}
          wallet={w.wallet}
        />
      ))}
      {flow.topBuyers.length ? <Text className={`pt-2 text-sm font-semibold ${INK}`}>Biggest buyers</Text> : null}
      {flow.topBuyers.map((w) => (
        <WalletRow
          key={w.wallet}
          note={`${w.buys} buys`}
          value={`+${usd(w.boughtUsd - w.soldUsd)}`}
          wallet={w.wallet}
        />
      ))}
    </View>
  )
}

function Wash({ flow }: { flow: FlowResult }) {
  const w = flow.washEvidence
  const share = w.totalUsd ? (w.roundTripUsd / w.totalUsd) * 100 : 0
  const washers = new Set(w.roundTrippers.map((r) => r.wallet)).size
  return (
    <View className="gap-2">
      <Line
        good={w.roundTrippers.length === 0}
        text={
          w.roundTrippers.length
            ? `${usd(w.roundTripUsd)} (${pct(share, 0)}) of the volume came from ${washers} wallets that bought and sold back to flat in the same pool`
            : 'No wallet bought and sold back to flat in one pool'
        }
      />
      {w.roundTrippers.map((r) => (
        <WalletRow
          key={`${r.wallet}${r.pool}`}
          note={`bought ${usd(r.boughtUsd)}, sold ${usd(r.soldUsd)} in ${r.buys + r.sells} trades`}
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
      {w.arbitrage.wallets ? (
        <Line
          good
          text={`${w.arbitrage.wallets} wallets (${usd(w.arbitrage.usd)}) bought in one pool and sold in another: arbitrage bots keeping your pools level. Real trades, not fake volume.`}
        />
      ) : null}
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

function DepthTable({ depth }: { depth: DepthResult }) {
  if (depth.note) return <Muted>{depth.note}</Muted>
  const cell = (side: 'sell' | 'buy', size: number) => depth.points.find((p) => p.side === side && p.sizeUsd === size)
  const sizes = [...new Set(depth.points.map((p) => p.sizeUsd))]
  // "No route" is a finding; "couldn't check" means Jupiter didn't answer, so we don't know.
  const fmt = (p: DepthResult['points'][number] | undefined) =>
    !p || p.status === 'failed'
      ? 'couldn’t check'
      : p.status === 'no route' || p.costPct == null
        ? 'no route'
        : p.costPct < 0.05
          ? '<0.1%'
          : pct(p.costPct)
  return (
    <View className="gap-2">
      <View className="flex-row">
        <Text className={`flex-1 text-xs ${SUB}`}>Size</Text>
        <Text className={`w-28 text-right text-xs ${SUB}`}>Selling loses</Text>
        <Text className={`w-28 text-right text-xs ${SUB}`}>Buying loses</Text>
      </View>
      {sizes.map((s) => (
        <View className="flex-row border-t border-neutral-200 pt-2 dark:border-neutral-800" key={s}>
          <Text className={`flex-1 font-medium ${INK}`}>{usd(s)}</Text>
          <Text className={`w-28 text-right ${INK}`}>{fmt(cell('sell', s))}</Text>
          <Text className={`w-28 text-right ${INK}`}>{fmt(cell('buy', s))}</Text>
        </View>
      ))}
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

function WalletRow({ note, value, wallet }: { note: string; value: string; wallet: string }) {
  return (
    <Pressable
      accessibilityHint="Opens the wallet on Solscan"
      accessibilityRole="link"
      className="min-h-11 flex-row items-center gap-2 active:opacity-60"
      onPress={() => solscan(wallet)}
    >
      <View className="flex-1">
        <Text className={`font-mono text-sm ${INK}`}>{short(wallet)}</Text>
        <Text className={`text-xs ${SUB}`}>{note}</Text>
      </View>
      <Text className={`font-semibold ${INK}`}>{value}</Text>
    </Pressable>
  )
}
