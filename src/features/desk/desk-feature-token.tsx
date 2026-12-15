import Ionicons from '@expo/vector-icons/Ionicons'
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useFocusEffect, useRouter } from 'expo-router'
import { Button } from 'heroui-native/button'
import { Tabs } from 'heroui-native/tabs'
import { useCallback, useEffect, useState } from 'react'
import { BackHandler, Linking, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import {
  apiCluster,
  solscanQuery,
  busiestPools,
  useChart,
  useDepth,
  useDesk,
  useFlow,
  useLocks,
  useVault,
  type ChartRange,
  type Desk,
  type DepthResult,
  type FlowResult,
  type TeamVault,
  type VaultLookup,
} from '@/features/desk/data-access/desk-api'
import { useWatchlist } from '@/features/desk/data-access/watchlist'
import { vaultFindings } from '@/features/desk/ui/vault-format'
import { DeskFeatureTeam, TeamActionBar, useTeam } from '@/features/desk/desk-feature-team'
import { Chip, HoldersCard, LocksCard, useNowSec, VaultCard, VaultTeam } from '@/features/desk/desk-feature-vault'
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
  extensionFindings,
  flowFindings,
  inPools,
  poolMoney,
  switchFindings,
  type Finding,
  type Segment,
} from '@/features/desk/ui/findings'
import {
  Chart,
  costLabel,
  CostChart,
  GapChart,
  gapPct,
  mix,
  PriceChart,
  Ring,
  ShareBar,
  SplitBar,
  StackBar,
  Swatch,
  useChartColors,
} from '@/features/desk/ui/desk-ui-charts'
import { ago, count, dexName, pct, plural, price, short, span, usd } from '@/features/desk/ui/format'
import { useTheme } from '@/features/shell/data-access/use-theme'

const solscan = (a: string) => Linking.openURL(`https://solscan.io/account/${a}${solscanQuery()}`)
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
  const { isDark, tintColor } = useTheme()
  const desk = useDesk(mint)
  const pools = busiestPools(desk.data?.pools)
  const flow = useFlow(mint, pools)
  const depth = useDepth(mint)
  const refreshing = desk.isRefetching || flow.isRefetching || depth.isRefetching
  // refetch ignores `enabled`: with no pools it would ask the server for the trades of none, and get a 400.
  const refetch = () => Promise.all([desk.refetch(), pools.length ? flow.refetch() : null, depth.refetch()])
  const refresh = (
    <RefreshControl
      colors={[tintColor]}
      onRefresh={() => void refetch()}
      progressBackgroundColor={isDark ? '#262626' : '#FFFFFF'}
      refreshing={refreshing}
    />
  )

  if (!desk.data)
    return (
      <View className="flex-1 bg-white dark:bg-black">
        <ScrollView contentContainerClassName="gap-4 p-4" refreshControl={refresh}>
          {desk.isError ? (
            <CantOpen message={desk.error.message} mint={mint} />
          ) : (
            <>
              <Loading />
              <Loading />
              <Loading />
            </>
          )}
        </ScrollView>
      </View>
    )

  return (
    <Loaded
      depth={depth}
      desk={desk.data}
      error={desk.isError ? desk.error.message : null}
      flow={flow}
      hasPools={pools.length > 0}
      refetch={refetch}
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
  refetch,
}: {
  depth: Depth
  desk: Desk
  error: string | null
  flow: Flow
  hasPools: boolean
  refetch: () => Promise<unknown>
}) {
  const team = useTeam(desk)
  const { isDark, tintColor } = useTheme()
  // Signed in, the team's own wallet joins the vault search, so a team finds its vault before anyone names it.
  const vault = useVault(desk.token.mint, team.active ? team.signedIn : null, { poll: true })
  const locks = useLocks(desk.token.mint)
  const client = useQueryClient()
  const [segment, setSegment] = useState<Segment>('overview')
  // Kept here, not in the card: each tab remounts its view, and the range should survive a trip to Pools.
  const [range, setRange] = useState<ChartRange>('7d')
  const [pulling, setPulling] = useState(false)
  const refresh = (
    <RefreshControl
      colors={[tintColor]}
      onRefresh={() => {
        setPulling(true)
        void Promise.all([
          refetch(),
          vault.refetch(),
          locks.refetch(),
          client.refetchQueries({ queryKey: ['chart', desk.token.mint], type: 'active' }),
        ]).finally(() => setPulling(false))
      }}
      progressBackgroundColor={isDark ? '#262626' : '#FFFFFF'}
      // Only for a pull: the vault's minute poll refetches too, and the spinner shouldn't drop in by itself.
      refreshing={pulling}
    />
  )
  // Views are tabs inside one screen: BACK steps out of a view to Overview before it leaves the desk.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (segment === 'overview') return false
        setSegment('overview')
        return true
      })
      return () => sub.remove()
    }, [segment]),
  )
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
        {error ? <Problem text={`Couldn’t refresh. ${error}`} /> : null}
        {segment === 'overview' ? (
          <>
            {/* The market first, then who can move the team's tokens and what they plan. */}
            <Overview
              depth={depth}
              desk={desk}
              flow={flow}
              go={setSegment}
              hasPools={hasPools}
              range={range}
              setRange={setRange}
              vault={vault.data}
            />
            <VaultCard desk={desk} team={team} vault={vault} />
            <LocksCard desk={desk} locks={locks} />
            <HoldersCard desk={desk} vault={vault} />
          </>
        ) : segment === 'pools' ? (
          <Pools desk={desk} />
        ) : segment === 'flow' ? (
          <FlowSegment depth={depth} flow={flow} hasPools={hasPools} />
        ) : (
          <>
            <Panel title="Team mode">
              <DeskFeatureTeam desk={desk} team={team} vault={vault.data} />
            </Panel>
            <VaultCard desk={desk} lockBelow team={team} vault={vault} />
            {team.active ? <VaultTeam desk={desk} team={team} vault={vault} /> : null}
            <Switches desk={desk} vaults={vault.data?.vaults} />
          </>
        )}
        <View className="items-center">
          <CoinGeckoLink />
          <Updated at={desk.at} />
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
      <TokenLogo size={40} symbol={token.symbol || token.name} uri={token.image} />
      <View className="flex-1">
        <Text className={`text-xl font-bold ${INK}`} numberOfLines={1}>
          {token.symbol || token.name}
        </Text>
        <Text className={`text-sm ${SUB}`} numberOfLines={1}>
          {/* When the symbol is the name (Bonk / Bonk), the address says more. */}
          {token.symbol && token.symbol.toLowerCase() === token.name.toLowerCase() ? short(token.mint) : token.name}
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
  range,
  setRange,
  vault,
}: {
  depth: Depth
  desk: Desk
  flow: Flow
  go: (s: Segment) => void
  hasPools: boolean
  range: ChartRange
  setRange: (r: ChartRange) => void
  vault?: VaultLookup
}) {
  const now = useNowSec()
  const items: Finding[] = [
    // A planned team move or a weak vault goes up with the rest; the vault card below has the detail.
    ...vaultFindings(vault, desk, now).filter((f) => f.tone === 'warn'),
    ...deskFindings(desk, vault?.vaults),
    ...(flow.data && flow.isError
      ? [
          {
            go: 'flow',
            text: `Couldn’t refresh the latest trades, so what they show is from ${ago(flow.data.at)}`,
            tone: 'unknown',
          } as const,
        ]
      : []),
    ...(flow.data
      ? flowFindings(flow.data)
      : !hasPools
        ? [{ text: 'No pools to read trades from', tone: 'unknown' } as const]
        : flow.isError
          ? [{ go: 'flow', text: `Couldn’t read the latest trades: ${flow.error.message}`, tone: 'unknown' } as const]
          : []),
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
      <PriceCard desk={desk} range={range} setRange={setRange} />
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

const RANGES: [ChartRange, string][] = [
  ['1d', '24 h'],
  ['7d', '7 days'],
  ['30d', '30 days'],
]

// The main pool is the one the price gaps are measured against; without one, the deepest.
function mainPool(desk: Desk) {
  const pools = desk.pools ?? []
  return (
    pools.find((p) => p.address === desk.gaps?.reference?.address) ??
    [...pools].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0]
  )
}

function PriceCard({ desk, range, setRange }: { desk: Desk; range: ChartRange; setRange: (r: ChartRange) => void }) {
  const k = useChartColors()
  const pool = mainPool(desk)
  const chart = useChart(desk.token.mint, pool?.address, range)
  const points = chart.data?.points ?? []
  const first = points[0]
  const last = points[points.length - 1]
  const change = first && last && first.close > 0 ? ((last.close - first.close) / first.close) * 100 : 0
  // gapPct cuts to 0.01%: a dip it shows as 0.00% isn't coloured as a fall.
  const up = change > -0.01
  const high = Math.max(...points.map((p) => p.high))
  const low = Math.min(...points.map((p) => p.low))
  const traded = points.reduce((s, p) => s + p.volume, 0)
  // A quiet pool may not have traded the whole range: say how long the line really covers.
  const over = first && last ? span(new Date(first.t * 1000).toISOString(), new Date(last.t * 1000).toISOString()) : ''
  // No pool means nothing to chart, so no range to pick either.
  if (!pool)
    return (
      <Panel title="Price">
        <Muted>
          {apiCluster() === 'solana:devnet'
            ? 'Devnet has no market, so there’s no price chart.'
            : desk.pools
              ? 'No pools trade this token yet, so there’s no price chart.'
              : 'Couldn’t load the pools, so there’s no price chart.'}
        </Muted>
      </Panel>
    )
  return (
    <Panel title="Price">
      <View accessibilityLabel="Chart range" accessibilityRole="radiogroup" className="flex-row gap-2">
        {RANGES.map(([value, label]) => (
          <Chip key={value} label={label} on={range === value} onPress={() => setRange(value)} />
        ))}
      </View>
      {chart.isPending ? (
        <Loading />
      ) : !chart.data ? (
        // A failed refresh keeps the last good chart; this is only for a chart that never loaded.
        <Muted>{`Couldn’t load the chart: ${chart.error?.message ?? ''}`}</Muted>
      ) : chart.data.note ? (
        <Muted>{chart.data.note}</Muted>
      ) : points.length < 2 ? (
        <Muted>{`No trades in the main pool in the last ${RANGES.find(([v]) => v === range)![1]}.`}</Muted>
      ) : (
        <>
          {/* The main pool's last trade, so it can differ a little from the token price in the header. */}
          <View>
            <Text className={`text-xs ${SUB}`}>Main pool price</Text>
            <View className="flex-row flex-wrap items-baseline gap-x-2">
              <Text className={`text-2xl font-semibold ${INK}`}>{price(last.close)}</Text>
              <Text className="text-sm font-semibold" style={{ color: up ? k.buy : k.sell }}>
                {`${gapPct(change)} over ${over}`}
              </Text>
            </View>
          </View>
          <Chart
            label={`Main pool price over ${over}: from ${price(first.close)} to ${price(last.close)}, ${gapPct(change)}. High ${price(high)}, low ${price(low)}. ${usd(traded)} traded in the main pool.`}
          >
            <PriceChart points={points} up={up} />
          </Chart>
          <Text className={`text-xs ${SUB}`}>{`High ${price(high)} · Low ${price(low)}`}</Text>
          <Muted>{`${pool.name} on ${dexName(pool.dex)}, the main pool: ${usd(traded)} traded over ${over}. Price and volume from CoinGecko.`}</Muted>
        </>
      )}
    </Panel>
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

// Pool names repeat (three "Bonk / SOL" on Orca): add the dex, and the start of the address when even that repeats.
function poolLabels(pools: Desk['pools']) {
  const base = (p: NonNullable<Desk['pools']>[number]) => `${p.name} · ${dexName(p.dex)}`
  const seen = new Map<string, number>()
  for (const p of pools ?? []) seen.set(base(p), (seen.get(base(p)) ?? 0) + 1)
  return (p: NonNullable<Desk['pools']>[number]) =>
    seen.get(base(p))! > 1 ? `${base(p)} · ${p.address.slice(0, 4)}` : base(p)
}

function PoolMoney({ desk }: { desk: Desk }) {
  const k = useChartColors()
  const pools = desk.pools
  const money = poolMoney(pools)
  const label = poolLabels(pools)
  if (!pools || !money)
    return (
      <Panel title="Money in pools">
        <Muted>Couldn’t load the pools.</Muted>
      </Panel>
    )
  const sorted = [...pools].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
  const shown = sorted.slice(0, MAX_POOLS)
  const restUsd = sorted.slice(MAX_POOLS).reduce((s, p) => s + (p.liquidityUsd ?? 0), 0)
  const total = money.usd ?? 0
  const main = mainPool(desk)
  // One shade per pool, dark to light by size, so each row matches its slice; smaller pools get the faintest.
  const color = (address: string, i: number) =>
    address === main?.address ? k.accent : mix(k.grey[0], k.line, shown.length > 1 ? i / shown.length : 0)
  const share = (v: number | null) => (v == null || !total ? '–' : pct((v / total) * 100, 0))
  const slices = [
    ...shown.map((p, i) => ({ color: color(p.address, i), value: p.liquidityUsd ?? 0 })),
    { color: k.line, value: restUsd },
  ]

  return (
    <Panel title="Money in pools">
      <View className="flex-row items-center gap-5">
        <Chart
          label={`${usd(total)} ${inPools(money)}. ${shown
            .map((p) => `${p.name} on ${dexName(p.dex)}: ${share(p.liquidityUsd)}`)
            .join(', ')}${restUsd ? `, smaller pools: ${share(restUsd)}` : ''}.`}
        >
          <Ring size={140} slices={slices} stroke={14} total={total}>
            {/* No pool reported its money: unknown, not $0. */}
            <Text className={`text-lg font-semibold ${INK}`}>
              {pools.some((p) => p.liquidityUsd != null) ? usd(total) : '–'}
            </Text>
            <Text className={`text-center text-xs ${SUB}`}>{inPools(money)}</Text>
          </Ring>
        </Chart>
        {main ? (
          <View className="flex-1 gap-1">
            <View className="flex-row items-center gap-1.5">
              <Swatch color={k.accent} round />
              <Text className={`text-xs ${SUB}`}>{desk.gaps?.reference ? 'Main pool' : 'Deepest pool'}</Text>
            </View>
            <Text className={`font-semibold ${INK}`}>{main.name}</Text>
            <Text className={`text-xs ${SUB}`}>{dexName(main.dex)}</Text>
            <Text className={`text-2xl font-light ${INK}`}>{share(main.liquidityUsd)}</Text>
            <Text className={`text-xs ${SUB}`}>of the money {money.capped ? 'in these pools' : 'in pools'}</Text>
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
                {p.name} <Text className={`text-xs ${SUB}`}>{label(p).slice(p.name.length + 3)}</Text>
              </Text>
              <Text className={`text-xs ${SUB}`}>
                {usd(p.volume24hUsd)} traded 24h · {plural(p.buys1h + p.sells1h, 'trade', 'trades')} last hour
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
            <Text className={`flex-1 text-sm ${SUB}`}>
              +{plural(sorted.length - shown.length, 'smaller pool', 'smaller pools')}
            </Text>
            <View className="items-end">
              <Text className={`text-sm ${INK}`}>{usd(restUsd)}</Text>
              <Text className={`text-xs ${SUB}`}>{share(restUsd)}</Text>
            </View>
          </View>
        ) : null}
      </View>
      <Muted>
        Money in each pool, from CoinGecko. Tap a pool to open it on GeckoTerminal.
        {money.capped
          ? ` CoinGecko lists pools ${money.count} at a time, busiest first; these are the first ${money.count}, so the token may have more.`
          : ''}
      </Muted>
    </Panel>
  )
}

const MAX_GAP_ROWS = 8

function Gaps({ desk }: { desk: Desk }) {
  const { gaps: g, pools } = desk
  const label = poolLabels(pools)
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
      label: label(p),
      main: p.address === ref.address,
      off: off.has(p.address),
    }))
    .sort((a, b) => Number(b.main) - Number(a.main) || Math.abs(b.gap) - Math.abs(a.gap))
  const shown = rows.slice(0, MAX_GAP_ROWS)
  if (g.compared < 2)
    return (
      <Panel title="Do the pools agree on price">
        <Muted>
          {`Couldn’t check: only one pool (${ref.name}) has $5K+ and traded in the last hour, so there’s no other price to compare it with.`}
        </Muted>
      </Panel>
    )

  return (
    <Panel title="Do the pools agree on price">
      <Text className={`text-sm leading-5 ${INK}`}>
        {g.gaps.length === 0
          ? `${g.compared === 2 ? 'Both' : `All ${g.compared}`} active pools agree on the price (within 1% of ${ref.name}).`
          : `${g.gaps.length} of ${g.compared} active pools ${g.gaps.length === 1 ? 'is' : 'are'} off the main pool (${ref.name}) by 1% or more. Bots arbitrage that gap, at your pools’ expense.`}
      </Text>
      <Chart
        label={`Price gap of each active pool against the main pool, ${ref.name}: ${shown
          .filter((r) => !r.main)
          .map((r) => `${r.label} ${gapPct(r.gap)}`)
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
        {/* Kept data stays on screen after a failed refresh, labelled with its age, in both panels alike. */}
        {flow.data && flow.isError ? (
          <Problem text={`Couldn’t refresh the trades, so these are from ${ago(flow.data.at)}.`} />
        ) : null}
        {flow.data ? (
          <FlowView flow={flow.data} />
        ) : !hasPools ? (
          <Muted>No pools to read trades from.</Muted>
        ) : flow.isError ? (
          <Problem text={flow.error.message} />
        ) : (
          <Loading />
        )}
      </Panel>
      <Panel title="How real is the volume">
        {flow.data ? (
          <Wash flow={flow.data} />
        ) : !hasPools ? (
          <Muted>No pools to read trades from.</Muted>
        ) : flow.isError ? (
          <Problem text={flow.error.message} />
        ) : (
          <Loading />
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
          label={`${plural(flow.buyers, 'wallet', 'wallets')} bought ${usd(flow.boughtUsd)}, ${plural(flow.sellers, 'wallet', 'wallets')} sold ${usd(flow.soldUsd)}.`}
        >
          <View className="gap-1.5">
            <View className="flex-row justify-between">
              <View>
                <Text className={`text-base font-semibold ${INK}`}>{usd(flow.boughtUsd)}</Text>
                <View className="flex-row items-center gap-1.5">
                  <Swatch color={k.buy} round />
                  <Text className={`text-xs ${SUB}`}>bought by {plural(flow.buyers, 'wallet', 'wallets')}</Text>
                </View>
              </View>
              <View className="items-end">
                <Text className={`text-base font-semibold ${INK}`}>{usd(flow.soldUsd)}</Text>
                <View className="flex-row items-center gap-1.5">
                  <Text className={`text-xs ${SUB}`}>sold by {plural(flow.sellers, 'wallet', 'wallets')}</Text>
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
        {tradeWindows(flow)}
        {flow.failedPools.length ? ` ${plural(flow.failedPools.length, 'pool', 'pools')} didn’t answer.` : ''}
      </Muted>
      {flow.topSellers.length ? <SubTitle text="Biggest sellers" /> : null}
      {flow.topSellers.map((w) => (
        <WalletRow
          color={k.sell}
          key={w.wallet}
          note={`${plural(w.sells, 'sell', 'sells')}${w.sliced ? ', in slices' : ''}${w.boughtUsd ? `, bought ${usd(w.boughtUsd)} back` : ''}`}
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
          note={plural(w.buys, 'buy', 'buys')}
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
  // Arbitrage is buying in one pool and selling in another: with one pool's trades it can't be seen at all.
  const onePool = flow.windows.length < 2
  const share = w.totalUsd ? (w.roundTripUsd / w.totalUsd) * 100 : 0
  const washers = w.roundTripWallets
  // Round trips and arbitrage come from different wallets, so the three parts add up to the total.
  const parts = [
    {
      color: k.warn,
      label: 'Round trips',
      note: w.roundTrippers.length
        ? `${plural(washers, 'wallet', 'wallets')} bought and sold back to flat in the same pool`
        : 'No wallet bought and sold back to flat in one pool',
      value: w.roundTripUsd,
    },
    {
      color: k.accent,
      label: 'Arbitrage',
      note: onePool
        ? 'Couldn’t check: needs trades from two pools or more, and these come from one'
        : w.arbitrage.wallets
          ? `${plural(w.arbitrage.wallets, 'wallet', 'wallets')} bought in one pool and sold in another: arbitrage bots keeping your pools level. Real trades, not fake volume.`
          : 'No wallet bought in one pool and sold in another',
      unknown: onePool,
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
              {'unknown' in p && p.unknown ? (
                <Text className={`text-sm ${SUB}`}>–</Text>
              ) : (
                <Text className={`text-sm ${INK}`}>
                  {usd(p.value)} <Text className={`${SUB}`}>· {of(p.value)}</Text>
                </Text>
              )}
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
        good={w.sameBlockCount === 0}
        text={
          w.sameBlockCount
            ? `${plural(w.sameBlockCount, 'wallet', 'wallets')} bought and sold in the same pool in the same block: bots`
            : 'No wallet traded both ways in one pool in one block'
        }
      />
      {w.anomalous.trades ? (
        <Line
          good={false}
          text={`CoinGecko marks ${plural(w.anomalous.trades, 'trade', 'trades')} (${usd(w.anomalous.usd)}) as anomalous`}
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
      <Muted>Price impact on the best route, compared with a $100 trade. Live quotes powered by Jupiter.</Muted>
    </View>
  )
}

function Switches({ desk, vaults }: { desk: Desk; vaults?: TeamVault[] }) {
  const c = desk.chain
  return (
    <Panel title="The token’s switches">
      {!c ? (
        <Muted>Couldn’t read the mint from the chain.</Muted>
      ) : (
        <>
          {switchFindings(desk, vaults).map((f) => (
            <Line good={f.tone === 'ok'} key={f.text} text={f.text} />
          ))}
          {extensionFindings(desk).map((f) => (
            <FindingRow finding={f} key={f.text} />
          ))}
          <Muted>{c.program === 'token-2022' ? 'Token-2022' : 'Classic SPL token'} · source: Solana chain</Muted>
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
        <Text className={`flex-1 text-xs ${SUB}`} numberOfLines={2}>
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
  const money = poolMoney(desk.pools)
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
        <StatRow label={token.marketCapIsFdv ? 'FDV' : 'Market cap'} value={usd(token.marketCapUsd)} />
        <StatRow label={money?.capped ? 'In top 20 pools' : 'Money in pools'} value={usd(money?.usd)} />
        <StatRow label="Traded 24h" value={usd(token.volume24hUsd)} />
        <StatRow label="Holders" value={token.holders?.count != null ? count(token.holders.count) : '–'} />
        <StatRow label="Pools" value={money ? `${money.count}${money.capped ? '+' : ''}` : '–'} />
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

// Which trades the flow comes from, said once: "the latest 300 trades in each of the 3 busiest pools, 20 min to 5 h".
function tradeWindows(flow: FlowResult) {
  const n = flow.windows.length
  if (!n) return 'No trades came back from the pools.'
  const trades = [...new Set(flow.windows.map((w) => w.trades))]
  const spans = flow.windows.map((w) => Date.parse(w.to) - Date.parse(w.from))
  const at = (ms: number) => span(new Date(0).toISOString(), new Date(ms).toISOString())
  const range =
    Math.min(...spans) === Math.max(...spans) ? at(spans[0]) : `${at(Math.min(...spans))} to ${at(Math.max(...spans))}`
  const what = trades.length === 1 ? `the latest ${plural(trades[0], 'trade', 'trades')}` : 'the latest trades'
  return n === 1
    ? `From ${what} in the busiest pool, covering ${range}.`
    : `From ${what} in each of the ${n} busiest pools, covering ${range}.`
}

// "Updated 3 min ago" that keeps counting while the screen is open.
function Updated({ at }: { at: string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  return <Text className={`text-xs ${SUB}`}>Updated {ago(at, now)} · pull down to refresh</Text>
}

// A desk that can't open: say why in plain words, show what was tried, and offer the way back.
function CantOpen({ message, mint }: { message: string; mint: string }) {
  const router = useRouter()
  const { mutedColor } = useTheme()
  return (
    <View className={`items-center gap-3 p-6 ${SURFACE}`}>
      <Ionicons color={mutedColor} name="search-outline" size={28} />
      <Text className={`text-center text-base font-semibold ${INK}`}>Couldn’t open this token</Text>
      <Text className={`text-center text-sm leading-5 ${SUB}`}>{message.replace(/'/g, '’')}</Text>
      <Text className={`font-mono text-xs ${SUB}`}>{mint.length > 12 ? short(mint) : mint}</Text>
      <Button onPress={() => (router.canGoBack() ? router.back() : router.replace('/desk'))} variant="secondary">
        <Button.Label>Try another token</Button.Label>
      </Button>
    </View>
  )
}
