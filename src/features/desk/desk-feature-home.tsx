import Ionicons from '@expo/vector-icons/Ionicons'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useRouter } from 'expo-router'
import { Button } from 'heroui-native/button'
import { Input } from 'heroui-native/input'
import { Skeleton } from 'heroui-native/skeleton'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Keyboard, Pressable, ScrollView, Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { DeskAlertsCard } from '@/features/desk/alerts/desk-alerts-card'
import { post, ServerError, useDesk, useVault } from '@/features/desk/data-access/desk-api'
import { useNowSec } from '@/features/desk/desk-feature-vault'
import { useWatchlist, type Watched } from '@/features/desk/data-access/watchlist'
import { CoinGeckoLink, INK, Label, Signal, SUB, SURFACE, TokenLogo } from '@/features/desk/ui/desk-ui'
import { byTone, deskFindings, poolMoney, tradeMix, type Finding } from '@/features/desk/ui/findings'
import { ago, price, usd } from '@/features/desk/ui/format'
import { vaultFindings } from '@/features/desk/ui/vault-format'
import { confirmSignature } from '@/features/desk/util/confirm-signature'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { formatError } from '@/features/wallet/util/format-error'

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
  const { isDark } = useTheme()
  const { cluster } = useAppCluster()
  const page = useRef<ComponentRef<typeof ScrollView>>(null)
  const open = (mint: string) => router.push({ pathname: '/desk/[mint]', params: { mint } })
  // Once the keyboard is up, scroll the address field above it. One listener at most: a focus may
  // bring no keyboard (it's already up, or a hardware one), and the next focus replaces it.
  const keyboardSub = useRef<ReturnType<typeof Keyboard.addListener> | null>(null)
  const reveal = () => {
    keyboardSub.current?.remove()
    keyboardSub.current = Keyboard.addListener('keyboardDidShow', () => {
      keyboardSub.current?.remove()
      keyboardSub.current = null
      page.current?.scrollToEnd()
    })
  }
  // Leaving the screen before the keyboard shows must not leave the listener behind.
  useEffect(() => () => keyboardSub.current?.remove(), [])

  return (
    <ShellUiPage ref={page}>
      <View className="gap-2">
        <Text className={`text-3xl font-semibold ${INK}`}>
          {list.length ? 'Your tokens' : 'Run your token in the open'}
        </Text>
        {/* Said up front: the first question a team asks is whether this app touches their keys. */}
        <View className="flex-row items-start gap-2">
          <Ionicons color={isDark ? '#34D399' : '#059669'} name="lock-closed" size={14} style={{ marginTop: 2 }} />
          <Text className={`flex-1 text-sm leading-5 ${SUB}`}>
            No sign-up, no keys. Your keys stay in your wallet app and you approve every action there. Our server reads
            public data and builds transactions for your wallet to check; it can’t sign for you or move anything of
            yours.
          </Text>
        </View>
      </View>

      {list.length ? (
        <View className="gap-2">
          {list.map((w) => (
            <TokenCard key={w.mint} onOpen={open} token={w} />
          ))}
        </View>
      ) : (
        <View className={`flex-row items-center gap-3 p-4 ${SURFACE}`}>
          <Ionicons color={isDark ? '#A3A3A3' : '#525252'} name="star-outline" size={22} />
          <Text className={`flex-1 text-sm leading-5 ${SUB}`}>
            Star a token on its desk and it lands here, with its price and what needs a look.
          </Text>
        </View>
      )}

      {/* The team flow first: it's what Token Desk is for, and the one judges can run end to end. */}
      <TryVault onOpen={open} />

      <OpenToken onFocus={reveal} onOpen={open} />

      <DeskAlertsCard />

      {/* Real tokens live on mainnet; on devnet they'd only say "not a token". */}
      {cluster.id === 'solana:devnet' ? null : (
        <View className="gap-2">
          <Label>Try one: see it as its team would</Label>
          <View className="flex-row flex-wrap gap-2">
            {EXAMPLES.map((w) => (
              <Pressable
                accessibilityLabel={`Open the ${w.name} desk`}
                accessibilityRole="button"
                className="min-h-11 flex-row items-center gap-2 rounded-full bg-neutral-100 px-4 active:opacity-60 dark:bg-neutral-900"
                key={w.mint}
                onPress={() => open(w.mint)}
              >
                <Text className={`font-semibold ${INK}`}>{w.symbol}</Text>
                <Text className={`text-sm ${SUB}`}>{w.name}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      <View className="pb-4">
        <CoinGeckoLink />
      </View>
    </ShellUiPage>
  )
}

// A starred token at a glance: price, money in pools, and up to three signals, most urgent first.
function TokenCard({ onOpen, token }: { onOpen: (mint: string) => void; token: Watched }) {
  const desk = useDesk(token.mint)
  const vault = useVault(token.mint)
  const now = useNowSec()
  const d = desk.data
  const { mutedColor } = useTheme()
  // A planned team move outranks everything; "no vault" is left to the desk, or every card would say it.
  const vaultSignals = d ? vaultFindings(vault.data, d, now).filter((f) => f.tone !== 'info') : []
  const signals: Finding[] = d
    ? [...vaultSignals, ...deskFindings(d, vault.data?.vaults), tradeMix(d)]
        .filter((f): f is Finding => !!f?.label)
        .sort(byTone)
        .slice(0, 3)
    : []
  const name = token.symbol || token.name
  const money = d ? poolMoney(d.pools) : null
  return (
    <Pressable
      accessibilityHint="Opens its desk"
      accessibilityLabel={
        d
          ? `${name}, ${price(d.token.priceUsd)}, updated ${ago(d.at)}. ${signals.map((s) => s.label).join(', ')}`
          : `${name}, ${desk.isError ? 'couldn’t load' : 'loading'}`
      }
      accessibilityRole="button"
      className={`gap-3 p-4 active:opacity-70 ${SURFACE}`}
      onPress={() => onOpen(token.mint)}
    >
      <View className="flex-row items-center gap-3">
        <TokenLogo size={36} symbol={name} uri={d?.token.image ?? token.image} />
        <View className="flex-1">
          <Text className={`text-base font-semibold ${INK}`} numberOfLines={1}>
            {name}
          </Text>
          <Text className={`text-xs ${SUB}`} numberOfLines={1}>
            {d ? `${token.name} · updated ${ago(d.at)}` : token.name}
          </Text>
        </View>
        <View className="items-end">
          <Text className={`text-base font-semibold ${INK}`}>{d ? price(d.token.priceUsd) : '–'}</Text>
          <Text className={`text-xs ${SUB}`}>
            {money ? `${usd(money.usd)} in ${money.capped ? `top ${money.count} pools` : 'pools'}` : ' '}
          </Text>
        </View>
        <Ionicons color={mutedColor} name="chevron-forward" size={18} />
      </View>
      {desk.isPending ? (
        <Skeleton className="h-6 w-2/3 rounded-full" />
      ) : !d ? (
        <Text className="text-sm text-red-600 dark:text-red-400">Couldn’t load: {desk.error?.message}</Text>
      ) : signals.length ? (
        <View className="flex-row flex-wrap gap-1.5">
          {/* Two proposals can share a label ("Team move proposed"), so the key carries the place too. */}
          {signals.map((s, i) => (
            <Signal finding={s} key={`${i}:${s.label}`} />
          ))}
        </View>
      ) : null}
    </Pressable>
  )
}

function OpenToken({ onFocus, onOpen }: { onFocus: () => void; onOpen: (mint: string) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const go = () => {
    if (!text.trim()) return setError('Paste a token address or a link first.')
    const mint = extractMint(text)
    if (!mint) return setError('That doesn’t contain a Solana token address.')
    setText('') // back on this screen, the field is ready for the next token
    onOpen(mint)
  }
  return (
    <View className="gap-2">
      <Label>Open a token</Label>
      <Text className={`text-sm leading-5 ${SUB}`}>
        Sign in as its team to buy back, burn, give up a switch or lock tokens in a vault. Anyone can see its price, its
        top 20 pools, who is buying and selling, and what a big sale would cost.
      </Text>
      <View className="flex-row items-center gap-2">
        <View className="flex-1">
          <Input
            accessibilityLabel="Token address or link"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(t) => (setText(t), setError(null))}
            onFocus={onFocus}
            onSubmitEditing={go}
            placeholder="Address, pump.fun or Jupiter link"
            returnKeyType="go"
            value={text}
          />
        </View>
        <Button onPress={go}>
          <Button.Label>Open</Button.Label>
        </Button>
      </View>
      {error ? <Text className="text-sm text-red-600 dark:text-red-400">{error}</Text> : null}
    </View>
  )
}

// Free, on devnet: a test token the wallet fully controls, to run the team vault end to end (judges included).
// Our devnet server pays for it with a throwaway devnet key; devnet tokens and SOL have no value.
function TryVault({ onOpen }: { onOpen: (mint: string) => void }) {
  const { cluster, setCluster } = useAppCluster()
  const wallet = useMobileWallet()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // busy disables the button only after a render: a fast double tap mustn't visit the wallet twice.
  const making = useRef(false)

  async function make() {
    if (making.current) return
    making.current = true
    setBusy(true)
    setError(null)
    try {
      // Ask the wallet for its devnet account now: some wallets give each network or connection its own.
      const account = await wallet.connect()
      const ask = () =>
        post<{ mint: string; signature: string; lastValidBlockHeight: string }>('/api/try', { wallet: account.address })
      // Coming straight back from the wallet app, Android can fail the first request before it leaves the phone
      // (seen with Fake Wallet: it never reached the server). Retry once; at worst that's a second free test token.
      const made = await ask().catch(async (e) => {
        if (e instanceof ServerError) throw e
        await new Promise((r) => setTimeout(r, 1500))
        return ask()
      })
      await confirmSignature({
        lastValidBlockHeight: BigInt(made.lastValidBlockHeight),
        rpc: wallet.client.rpc,
        signature: made.signature,
      })
      onOpen(made.mint)
    } catch (e) {
      setError(formatError(e))
    } finally {
      making.current = false
      setBusy(false)
    }
  }

  return (
    <View className={`gap-3 p-4 ${SURFACE}`}>
      <Text className={`text-base font-semibold ${INK}`}>Try the team vault</Text>
      <Text className={`text-sm leading-5 ${SUB}`}>
        Get a free test token on devnet that your wallet controls, then sign in as its team: lock it in a vault, propose
        a move, and run it after the notice. Devnet tokens have no value.
      </Text>
      {cluster.id === 'solana:devnet' ? (
        <Button isDisabled={busy} onPress={make}>
          <Button.Label>{busy ? 'Making your token…' : 'Make me a test token'}</Button.Label>
        </Button>
      ) : (
        <Button onPress={() => setCluster('solana:devnet')} variant="secondary">
          <Button.Label>Switch to Devnet to try it</Button.Label>
        </Button>
      )}
      {error ? <Text className="text-sm text-red-600 dark:text-red-400">{error}</Text> : null}
    </View>
  )
}
