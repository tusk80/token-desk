import Ionicons from '@expo/vector-icons/Ionicons'
import { Card } from 'heroui-native/card'
import { Skeleton } from 'heroui-native/skeleton'
import type { ComponentProps, ReactNode } from 'react'
import { Image, Linking, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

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
import { DeskFeatureTeam } from '@/features/desk/desk-feature-team'
import { ago, pct, price, short, span, usd } from '@/features/desk/ui/format'
import { useTheme } from '@/features/shell/data-access/use-theme'

const solscan = (a: string) => Linking.openURL(`https://solscan.io/account/${a}`)
const gecko = (pool: string) => Linking.openURL(`https://www.geckoterminal.com/solana/pools/${pool}`)

export function DeskFeatureToken({ mint }: { mint: string }) {
  const desk = useDesk(mint)
  const pools = busiestPools(desk.data?.pools)
  const flow = useFlow(mint, pools)
  const depth = useDepth(mint)
  const refreshing = desk.isRefetching || flow.isRefetching || depth.isRefetching

  return (
    <ScrollView
      className="flex-1 bg-white dark:bg-black"
      contentContainerClassName="gap-4 px-4 py-2 pb-10"
      refreshControl={
        <RefreshControl
          onRefresh={() => void Promise.all([desk.refetch(), flow.refetch(), depth.refetch()])}
          refreshing={refreshing}
        />
      }
    >
      {desk.isPending ? (
        <Loading />
      ) : desk.isError ? (
        <Problem text={desk.error.message} />
      ) : (
        <Overview desk={desk.data} />
      )}
      {desk.data ? <DeskFeatureTeam desk={desk.data} /> : null}
      {desk.data ? <Switches desk={desk.data} /> : null}
      {desk.data ? <Pools desk={desk.data} /> : null}
      <Section icon="water-outline" title="What a big trade costs">
        {depth.isPending ? (
          <Loading />
        ) : depth.isError ? (
          <Problem text={depth.error.message} />
        ) : (
          <Depth depth={depth.data} />
        )}
      </Section>
      <Section icon="people-outline" title="Who is buying and selling">
        {flow.isPending && pools.length > 0 ? (
          <Loading />
        ) : flow.isError ? (
          <Problem text={flow.error.message} />
        ) : flow.data ? (
          <FlowView flow={flow.data} />
        ) : (
          <Muted>No pools to read trades from.</Muted>
        )}
      </Section>
      <Section icon="analytics-outline" title="How real is the volume">
        {flow.data ? <Wash flow={flow.data} /> : flow.isError ? <Problem text={flow.error.message} /> : <Loading />}
      </Section>
      {desk.data?.notChecked.length ? <Muted>Couldn’t check: {desk.data.notChecked.join('; ')}.</Muted> : null}
      <Pressable onPress={() => Linking.openURL('https://www.coingecko.com/en/api')}>
        <Text className="text-center text-sm text-neutral-500 underline">Data by CoinGecko API</Text>
      </Pressable>
      {desk.data ? (
        <Text className="text-center text-xs text-neutral-500">Updated {ago(desk.data.at)} · pull down to refresh</Text>
      ) : null}
    </ScrollView>
  )
}

function Overview({ desk }: { desk: Desk }) {
  const { token } = desk
  const watch = useWatchlist()
  const { tintColor } = useTheme()
  const watched = watch.isWatched(token.mint)
  return (
    <Card className="w-full p-4">
      <Card.Body className="gap-4">
        <View className="flex-row items-center gap-3">
          {token.image ? (
            <Image className="h-12 w-12 rounded-full" source={{ uri: token.image }} />
          ) : (
            <View className="h-12 w-12 rounded-full bg-neutral-200 dark:bg-neutral-800" />
          )}
          <View className="flex-1">
            <Text className="text-2xl font-bold text-neutral-900 dark:text-white">{token.symbol || token.name}</Text>
            <Text className="text-sm text-neutral-500">{token.name}</Text>
          </View>
          <Pressable
            accessibilityLabel={watched ? 'Stop watching this token' : 'Watch this token'}
            onPress={() =>
              watched
                ? watch.remove(token.mint)
                : watch.add({ mint: token.mint, name: token.name, symbol: token.symbol, image: token.image })
            }
          >
            <Ionicons color={tintColor} name={watched ? 'star' : 'star-outline'} size={26} />
          </Pressable>
        </View>
        <View className="flex-row flex-wrap gap-y-3">
          <Stat label="Price" value={price(token.priceUsd)} />
          <Stat label="Market cap" value={usd(token.marketCapUsd)} />
          <Stat label="Money in pools" value={usd(token.liquidityUsd)} />
          <Stat label="Traded 24h" value={usd(token.volume24hUsd)} />
          <Stat label="Holders" value={token.holders?.count?.toLocaleString('en-US') ?? '–'} />
          <Stat label="Top 10 hold" value={pct(token.holders?.top10Pct, 0)} />
        </View>
      </Card.Body>
    </Card>
  )
}

function Switches({ desk }: { desk: Desk }) {
  const c = desk.chain
  if (!c)
    return (
      <Section icon="key-outline" title="The token’s switches">
        <Muted>Couldn’t read the mint from the chain.</Muted>
      </Section>
    )
  return (
    <Section icon="key-outline" title="The token’s switches">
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
        text={c.freezeAuthority ? `Wallet ${short(c.freezeAuthority)} can freeze holders` : 'Nobody can freeze holders'}
      />
      <Muted>
        {c.program === 'token-2022'
          ? `Token-2022${c.extensions.length ? `: ${c.extensions.join(', ')}` : ''}`
          : 'Classic SPL token'}{' '}
        · source: Solana chain
      </Muted>
    </Section>
  )
}

function Pools({ desk }: { desk: Desk }) {
  const pools = desk.pools
  const g = desk.gaps
  if (!pools)
    return (
      <Section icon="git-network-outline" title="Pools">
        <Muted>Couldn’t load the pools.</Muted>
      </Section>
    )
  const gapOf = new Map(g?.gaps.map((x) => [x.address, x.gapPct]))
  const shown = [...pools].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0)).slice(0, 8)
  return (
    <Section icon="git-network-outline" title={`${pools.length} pools`}>
      {g?.reference ? (
        <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">
          {g.gaps.length === 0
            ? `All ${g.compared} active pools agree on the price (within 1% of ${g.reference.name}).`
            : `${g.gaps.length} of ${g.compared} active pools are off the main pool (${g.reference.name}) by 1% or more. Bots arbitrage that gap, at your pools’ expense.`}
        </Text>
      ) : (
        <Muted>No pool with $5K+ traded in the last hour, so prices can’t be compared right now.</Muted>
      )}
      {shown.map((p) => {
        const gap = gapOf.get(p.address)
        return (
          <Pressable
            className="flex-row items-center gap-2 border-t border-neutral-100 pt-2 dark:border-neutral-900"
            key={p.address}
            onPress={() => gecko(p.address)}
          >
            <View className="flex-1">
              <Text className="font-medium text-neutral-900 dark:text-white">
                {p.name} <Text className="text-xs text-neutral-500">{p.dex}</Text>
              </Text>
              <Text className="text-xs text-neutral-500">
                {usd(p.liquidityUsd)} in pool · {usd(p.volume24hUsd)} traded 24h · {p.buys1h + p.sells1h} trades last
                hour
              </Text>
            </View>
            {gap != null ? (
              <Text className={gap > 0 ? 'font-semibold text-amber-500' : 'font-semibold text-sky-500'}>
                {gap > 0 ? '+' : ''}
                {gap.toFixed(1)}%
              </Text>
            ) : null}
          </Pressable>
        )
      })}
      {pools.length > shown.length ? <Muted>+{pools.length - shown.length} smaller pools</Muted> : null}
    </Section>
  )
}

function Depth({ depth }: { depth: DepthResult }) {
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
        <Text className="flex-1 text-xs text-neutral-500">Size</Text>
        <Text className="w-24 text-right text-xs text-neutral-500">Selling loses</Text>
        <Text className="w-24 text-right text-xs text-neutral-500">Buying loses</Text>
      </View>
      {sizes.map((s) => (
        <View className="flex-row" key={s}>
          <Text className="flex-1 font-medium text-neutral-900 dark:text-white">{usd(s)}</Text>
          <Text className="w-24 text-right text-neutral-900 dark:text-white">{fmt(cell('sell', s))}</Text>
          <Text className="w-24 text-right text-neutral-900 dark:text-white">{fmt(cell('buy', s))}</Text>
        </View>
      ))}
      <Muted>Price impact on the best route, from live Jupiter quotes, compared with a $100 trade.</Muted>
    </View>
  )
}

function FlowView({ flow }: { flow: FlowResult }) {
  const net = flow.boughtUsd - flow.soldUsd
  const total = flow.boughtUsd + flow.soldUsd
  return (
    <View className="gap-3">
      <Text className="text-base text-neutral-900 dark:text-white">
        {net >= 0 ? 'Net buying' : 'Net selling'} of <Text className="font-bold">{usd(Math.abs(net))}</Text>:{' '}
        {flow.buyers} wallets bought {usd(flow.boughtUsd)}, {flow.sellers} sold {usd(flow.soldUsd)}.
      </Text>
      {total > 0 ? (
        <View className="h-2 flex-row overflow-hidden rounded-full">
          <View className="bg-emerald-500" style={{ flex: flow.boughtUsd }} />
          <View className="bg-rose-500" style={{ flex: flow.soldUsd }} />
        </View>
      ) : null}
      <Muted>
        From the latest trades of the {flow.windows.length} busiest pools:{' '}
        {flow.windows.map((w) => `${w.trades} trades over ${span(w.from, w.to)}`).join(', ')}.
        {flow.failedPools.length ? ` ${flow.failedPools.length} pool(s) didn’t answer.` : ''}
      </Muted>
      {flow.topSellers.length ? (
        <Text className="font-semibold text-neutral-900 dark:text-white">Biggest sellers</Text>
      ) : null}
      {flow.topSellers.map((w) => (
        <WalletRow
          key={w.wallet}
          note={`${w.sells} sells${w.sliced ? ', in slices' : ''}${w.boughtUsd ? `, bought ${usd(w.boughtUsd)} back` : ''}`}
          value={`-${usd(w.soldUsd - w.boughtUsd)}`}
          wallet={w.wallet}
        />
      ))}
      {flow.topBuyers.length ? (
        <Text className="font-semibold text-neutral-900 dark:text-white">Biggest buyers</Text>
      ) : null}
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

function WalletRow({ note, value, wallet }: { note: string; value: string; wallet: string }) {
  return (
    <Pressable
      accessibilityHint="Opens the wallet on Solscan"
      className="flex-row items-center gap-2"
      onPress={() => solscan(wallet)}
    >
      <View className="flex-1">
        <Text className="font-mono text-sm text-neutral-900 dark:text-white">{short(wallet)}</Text>
        <Text className="text-xs text-neutral-500">{note}</Text>
      </View>
      <Text className="font-semibold text-neutral-900 dark:text-white">{value}</Text>
    </Pressable>
  )
}

function Section({
  children,
  icon,
  title,
}: {
  children: ReactNode
  icon: ComponentProps<typeof Ionicons>['name']
  title: string
}) {
  const { tintColor } = useTheme()
  return (
    <Card className="w-full p-4">
      <Card.Body className="gap-3">
        <View className="flex-row items-center gap-2">
          <Ionicons color={tintColor} name={icon} size={20} />
          <Card.Title className="text-lg font-bold">{title}</Card.Title>
        </View>
        {children}
      </Card.Body>
    </Card>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="w-1/3">
      <Text className="text-base font-bold text-neutral-900 dark:text-white">{value}</Text>
      <Text className="text-xs text-neutral-500">{label}</Text>
    </View>
  )
}

function Line({ good, text }: { good: boolean; text: string }) {
  return (
    <View className="flex-row items-start gap-2">
      <Ionicons color={good ? '#10B981' : '#F59E0B'} name={good ? 'checkmark-circle' : 'alert-circle'} size={18} />
      <Text className="flex-1 text-sm leading-5 text-neutral-900 dark:text-white">{text}</Text>
    </View>
  )
}

const Muted = ({ children }: { children: ReactNode }) => (
  <Text className="text-xs leading-4 text-neutral-500">{children}</Text>
)
const Loading = () => <Skeleton className="h-16 w-full rounded-xl" />
const Problem = ({ text }: { text: string }) => <Text className="text-sm text-red-500">{text}</Text>
