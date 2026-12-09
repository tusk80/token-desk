import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Input } from 'heroui-native/input'
import { useState } from 'react'
import { Image, Linking, Pressable, Text, View } from 'react-native'

import { DeskAlertsCard } from '@/features/desk/alerts/desk-alerts-card'
import { useWatchlist, type Watched } from '@/features/desk/data-access/watchlist'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

// Accept a bare address or any link with one in it (pump.fun, Jupiter, Solscan, DexScreener...).
export function extractMint(text: string): string | null {
  const m = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g)
  return m ? m.sort((a, b) => b.length - a.length)[0] : null
}

const EXAMPLES: Watched[] = [
  { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', name: 'Jupiter', symbol: 'JUP', image: null },
  { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', name: 'Bonk', symbol: 'BONK', image: null },
  { mint: 'CKfatsPMUf8SkiURsDXs7eK6GWb4Jsd6UDbs7twMCWxo', name: 'BonkEarn', symbol: 'BERN', image: null },
]

export function DeskFeatureHome() {
  const router = useRouter()
  const { list } = useWatchlist()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const open = (mint: string) => router.push({ pathname: '/desk/[mint]', params: { mint } })

  return (
    <ShellUiPage>
      <View className="gap-2">
        <Text className="text-3xl font-semibold text-neutral-900 dark:text-white">
          Your token’s market, every morning
        </Text>
        <Text className="text-base leading-6 text-neutral-600 dark:text-neutral-300">
          Every pool, who is buying and selling, what a big sale would cost, and how much of the volume is real. For the
          team behind a Solana token.
        </Text>
      </View>

      {/* Said up front: the first question a team asks is whether this app touches their keys. */}
      <View className="flex-row items-start gap-2 rounded-xl bg-emerald-50 p-3 dark:bg-emerald-950">
        <Ionicons color="#10B981" name="lock-closed" size={18} />
        <Text className="flex-1 text-sm leading-5 text-emerald-900 dark:text-emerald-100">
          No sign-up, no keys. Your wallet’s keys never leave Phantom, every action is approved by you there, and our
          server only reads public market data.
        </Text>
      </View>

      <Card className="w-full gap-3 p-4">
        <Card.Body className="gap-3">
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(t) => (setText(t), setError(null))}
            placeholder="Token address or a pump.fun / Jupiter link"
            value={text}
          />
          {error ? <Text className="text-sm text-red-500">{error}</Text> : null}
          <Button
            isDisabled={!text.trim()}
            onPress={() => {
              const mint = extractMint(text)
              if (!mint) return setError('That doesn’t contain a Solana token address.')
              open(mint)
            }}
          >
            <Button.Label>Open desk</Button.Label>
          </Button>
        </Card.Body>
      </Card>

      {list.length > 0 ? <TokenList title="Your tokens" items={list} onOpen={open} /> : null}
      <DeskAlertsCard />
      <TokenList title="Try one: see it as its team would" items={EXAMPLES} onOpen={open} />

      <Pressable onPress={() => Linking.openURL('https://www.coingecko.com/en/api')}>
        <Text className="pb-6 text-center text-sm text-neutral-500 underline">Data by CoinGecko API</Text>
      </Pressable>
    </ShellUiPage>
  )
}

function TokenList({ items, onOpen, title }: { items: Watched[]; onOpen: (mint: string) => void; title: string }) {
  const { mutedColor } = useTheme()
  return (
    <View className="gap-2">
      <Text className="text-lg font-semibold text-neutral-900 dark:text-white">{title}</Text>
      {items.map((w) => (
        <Pressable
          accessibilityRole="button"
          className="flex-row items-center gap-3 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800"
          key={w.mint}
          onPress={() => onOpen(w.mint)}
        >
          {w.image ? (
            <Image className="h-8 w-8 rounded-full" source={{ uri: w.image }} />
          ) : (
            <View className="h-8 w-8 rounded-full bg-neutral-200 dark:bg-neutral-800" />
          )}
          <View className="flex-1">
            <Text className="font-semibold text-neutral-900 dark:text-white">{w.symbol || w.name}</Text>
            <Text className="text-sm text-neutral-500">{w.name}</Text>
          </View>
          <Ionicons color={mutedColor} name="chevron-forward" size={18} />
        </Pressable>
      ))}
    </View>
  )
}
