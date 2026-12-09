import Ionicons from '@expo/vector-icons/Ionicons'
import { address, getBase58Decoder, getBase64Encoder, getTransactionDecoder, type Instruction } from '@solana/kit'
import {
  AuthorityType,
  findAssociatedTokenPda,
  getBurnCheckedInstruction,
  getSetAuthorityInstruction,
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token-2022'
import { useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Input } from 'heroui-native/input'
import { useState } from 'react'
import { Alert, Linking, Pressable, Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import type { Desk } from '@/features/desk/data-access/desk-api'
import { short } from '@/features/desk/ui/format'
import { confirmSignature } from '@/features/desk/util/confirm-signature'
import { parseAmount } from '@/features/desk/util/parse-amount'
import { createSignInPayload } from '@/features/wallet/util/create-sign-in-payload'
import { createSignInSession } from '@/features/wallet/util/create-sign-in-session'
import { formatError } from '@/features/wallet/util/format-error'

const API_URL = process.env.EXPO_PUBLIC_API_URL

type Result = { ok: boolean; text: string; signature?: string }

// Ask before anything that moves money or can't be undone; resolves false on Cancel.
const confirm = (title: string, body: string, action: string) =>
  new Promise<boolean>((resolve) =>
    Alert.alert(title, body, [
      { onPress: () => resolve(false), style: 'cancel', text: 'Cancel' },
      { onPress: () => resolve(true), style: 'destructive', text: action },
    ]),
  )

export function DeskFeatureTeam({ desk }: { desk: Desk }) {
  const wallet = useMobileWallet()
  const { account } = wallet
  const { cluster } = useAppCluster()
  const [signedIn, setSignedIn] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const { token, chain: mint } = desk
  const me = account?.address
  const onMainnet = cluster.id === 'solana:mainnet'

  const roles = me
    ? [
        mint?.mintAuthority === me && 'mint switch',
        mint?.freezeAuthority === me && 'freeze switch',
        desk.team.includes(me) && mint?.mintAuthority !== me && mint?.freezeAuthority !== me && 'creator (CoinGecko)',
      ].filter((r): r is string => !!r)
    : []

  async function run(label: string, fn: () => Promise<Result>) {
    setBusy(label)
    setResult(null)
    try {
      setResult(await fn())
    } catch (e) {
      setResult({ ok: false, text: formatError(e), signature: (e as { signature?: string }).signature })
    } finally {
      setBusy(null)
    }
  }

  // Free and sends nothing: Sign In With Solana proves this phone controls the wallet.
  const signIn = () =>
    run('signin', async () => {
      const acc = account ?? (await wallet.connect())
      const out = await wallet.signIn(
        createSignInPayload({
          account: acc,
          cluster: cluster.id,
          session: createSignInSession(),
          statement: `Open the ${token.symbol || token.name} desk as its team.`,
        }),
      )
      if (out.account.address !== acc.address) throw new Error('The wallet signed in with a different account.')
      setSignedIn(out.account.address)
      return { ok: true, text: 'Signed in. Nothing was sent and nothing was spent.' }
    })

  async function send(instructions: Instruction[]) {
    const { value: bh } = await wallet.client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
    const signature = await wallet.sendTransactions(instructions)
    return confirmSignature({ lastValidBlockHeight: bh.lastValidBlockHeight, rpc: wallet.client.rpc, signature })
  }

  const program = mint?.program === 'token-2022' ? TOKEN_2022_PROGRAM_ADDRESS : TOKEN_PROGRAM_ADDRESS

  const giveUp = (type: AuthorityType, what: string) =>
    run(what, async () => {
      const yes = await confirm(
        `Give up the ${what}?`,
        `This can never be undone. After it, nobody, including you, can ${type === AuthorityType.MintTokens ? 'print more' : 'freeze holders'} of ${token.symbol}.`,
        'Give it up',
      )
      if (!yes) return { ok: false, text: 'Cancelled. Nothing was sent.' }
      const ix = getSetAuthorityInstruction(
        { authorityType: type, newAuthority: null, owned: address(token.mint), owner: address(me!) },
        { programAddress: program },
      )
      const signature = await send([ix])
      return { ok: true, signature, text: `Done: the ${what} is gone for good.` }
    })

  return (
    <Card className="w-full p-4">
      <Card.Body className="gap-3">
        <Card.Title className="text-lg font-bold">Team mode</Card.Title>
        {!signedIn || signedIn !== me ? (
          <>
            <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">
              Run {token.symbol || 'this token'}? Sign in with the wallet that holds its switches or created it. Signing
              in is free and sends nothing.
            </Text>
            <Button isDisabled={!!busy} onPress={signIn}>
              <Button.Label>{busy === 'signin' ? 'Waiting for your wallet…' : 'Sign in as the team'}</Button.Label>
            </Button>
          </>
        ) : (
          <>
            <Text className="text-sm leading-5 text-neutral-900 dark:text-white">
              {roles.length
                ? `Signed in as ${short(signedIn)}: you hold the ${roles.join(' and the ')}.`
                : `Signed in as ${short(signedIn)}, which isn't one of ${token.symbol}'s team wallets. Buyback works from any wallet; the switches only answer to their holder.`}
            </Text>
            {!onMainnet ? (
              <Text className="text-sm text-amber-600">Switch to Mainnet in Settings: this token lives there.</Text>
            ) : (
              <>
                <Buyback desk={desk} disabled={!!busy} run={run} />
                <Burn desk={desk} disabled={!!busy} program={program} run={run} send={send} />
                {roles.includes('mint switch') ? (
                  <Button
                    isDisabled={!!busy}
                    onPress={() => giveUp(AuthorityType.MintTokens, 'mint switch')}
                    variant="outline"
                  >
                    <Button.Label>Give up the mint switch</Button.Label>
                  </Button>
                ) : null}
                {roles.includes('freeze switch') ? (
                  <Button
                    isDisabled={!!busy}
                    onPress={() => giveUp(AuthorityType.FreezeAccount, 'freeze switch')}
                    variant="outline"
                  >
                    <Button.Label>Give up the freeze switch</Button.Label>
                  </Button>
                ) : null}
              </>
            )}
          </>
        )}
        <View className="flex-row items-start gap-2">
          <Ionicons color="#10B981" name="lock-closed" size={14} />
          <Text className="flex-1 text-xs leading-4 text-neutral-500">
            Your keys stay in your wallet. Token Desk can’t sign or move anything: your wallet shows you every
            transaction before you approve it.
          </Text>
        </View>
        {busy && busy !== 'signin' ? (
          <Text className="text-sm text-neutral-500">Waiting for your wallet and the chain…</Text>
        ) : null}
        {result ? <ResultLine result={result} /> : null}
      </Card.Body>
    </Card>
  )
}

function Buyback({
  desk,
  disabled,
  run,
}: {
  desk: Desk
  disabled: boolean
  run: (label: string, fn: () => Promise<Result>) => void
}) {
  const wallet = useMobileWallet()
  const [sol, setSol] = useState('0.05')
  const { token } = desk
  return (
    <View className="gap-2 border-t border-neutral-100 pt-3 dark:border-neutral-900">
      <Text className="font-semibold text-neutral-900 dark:text-white">Buy back {token.symbol}</Text>
      <View className="flex-row items-center gap-2">
        <View className="flex-1">
          <Input editable={!disabled} keyboardType="decimal-pad" onChangeText={setSol} value={sol} />
        </View>
        <Text className="text-neutral-700 dark:text-neutral-300">SOL</Text>
      </View>
      <Button
        isDisabled={disabled || !(Number(sol) > 0)}
        onPress={() =>
          run('buyback', async () => {
            const res = await fetch(
              `${API_URL}/api/buyback?mint=${token.mint}&wallet=${wallet.account!.address}&sol=${Number(sol)}`,
            )
            const q = await res.json()
            if (!res.ok) throw new Error(q.error ?? 'Could not build the buyback.')
            const tokens = Number(q.outAmount) / 10 ** (desk.chain?.decimals ?? 0)
            const yes = await confirm(
              'Buy back on mainnet?',
              `Spend ${sol} SOL for about ${tokens.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${token.symbol} through Jupiter (${q.priceImpactPct.toFixed(2)}% price impact). This is a real trade.`,
              'Buy',
            )
            if (!yes) return { ok: false, text: 'Cancelled. Nothing was sent.' }
            const tx = getTransactionDecoder().decode(getBase64Encoder().encode(q.transaction))
            const { context } = await wallet.client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
            const sig = getBase58Decoder().decode(await wallet.signAndSendTransaction(tx, context.slot))
            await confirmSignature({
              lastValidBlockHeight: BigInt(q.lastValidBlockHeight),
              rpc: wallet.client.rpc,
              signature: sig,
            })
            return {
              ok: true,
              signature: sig,
              text: `Bought back about ${tokens.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${token.symbol}.`,
            }
          })
        }
      >
        <Button.Label>Buy back with {sol || '0'} SOL</Button.Label>
      </Button>
    </View>
  )
}

function Burn({
  desk,
  disabled,
  program,
  run,
  send,
}: {
  desk: Desk
  disabled: boolean
  program: typeof TOKEN_PROGRAM_ADDRESS | typeof TOKEN_2022_PROGRAM_ADDRESS
  run: (label: string, fn: () => Promise<Result>) => void
  send: (ix: Instruction[]) => Promise<string>
}) {
  const wallet = useMobileWallet()
  const [amount, setAmount] = useState('')
  const owner = wallet.account!.address
  const { token } = desk
  const decimals = desk.chain?.decimals
  const balance = useQuery({
    queryKey: ['desk-balance', wallet.chain, owner, token.mint],
    queryFn: async () => {
      const [ata] = await findAssociatedTokenPda({
        mint: address(token.mint),
        owner: address(owner),
        tokenProgram: program,
      })
      // getAccountInfo, not getTokenAccountBalance: the free PublicNode RPC refuses the latter.
      // A missing token account (value null) is a zero balance, not an error; a failed read throws.
      const { value } = await wallet.client.rpc
        .getAccountInfo(ata, { commitment: 'confirmed', encoding: 'jsonParsed' })
        .send()
      const amt = (value?.data as { parsed?: { info?: { tokenAmount?: { amount: string; uiAmountString: string } } } })
        ?.parsed?.info?.tokenAmount
      return { ata, raw: BigInt(amt?.amount ?? '0'), ui: amt?.uiAmountString ?? '0' }
    },
  })
  if (decimals == null || !balance.data || balance.data.raw === 0n) return null
  const raw = parseAmount(amount, decimals)
  const valid = raw != null && raw > 0n && raw <= balance.data.raw

  return (
    <View className="gap-2 border-t border-neutral-100 pt-3 dark:border-neutral-900">
      <Text className="font-semibold text-neutral-900 dark:text-white">
        Burn {token.symbol} <Text className="text-xs font-normal text-neutral-500">(you hold {balance.data.ui})</Text>
      </Text>
      <Input
        editable={!disabled}
        keyboardType="decimal-pad"
        onChangeText={setAmount}
        placeholder="Amount to burn"
        value={amount}
      />
      <Button
        isDisabled={disabled || !valid}
        onPress={() =>
          run('burn', async () => {
            const yes = await confirm(
              `Burn ${amount} ${token.symbol}?`,
              'Burned tokens are destroyed forever and leave the supply.',
              'Burn',
            )
            if (!yes) return { ok: false, text: 'Cancelled. Nothing was sent.' }
            const ix = getBurnCheckedInstruction(
              {
                account: balance.data!.ata,
                amount: raw!,
                authority: address(owner),
                decimals,
                mint: address(token.mint),
              },
              { programAddress: program },
            )
            const signature = await send([ix])
            void balance.refetch()
            return { ok: true, signature, text: `Burned ${amount} ${token.symbol}.` }
          })
        }
        variant="outline"
      >
        <Button.Label>Burn</Button.Label>
      </Button>
    </View>
  )
}

function ResultLine({ result }: { result: Result }) {
  return (
    <View className="gap-1">
      <Text className={result.ok ? 'text-sm text-emerald-600' : 'text-sm text-red-500'}>{result.text}</Text>
      {result.signature ? (
        <Pressable onPress={() => Linking.openURL(`https://solscan.io/tx/${result.signature}`)}>
          <Text className="text-sm text-sky-500 underline">See it on Solscan</Text>
        </Pressable>
      ) : null}
    </View>
  )
}
