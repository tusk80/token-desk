import Ionicons from '@expo/vector-icons/Ionicons'
import { address, type Instruction } from '@solana/kit'
import {
  AuthorityType,
  findAssociatedTokenPda,
  getBurnCheckedInstruction,
  getSetAuthorityInstruction,
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token-2022'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Input } from 'heroui-native/input'
import { useEffect, useRef, useState } from 'react'
import { Alert, KeyboardAvoidingView, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import {
  apiCluster,
  get,
  refreshDesk,
  solscanQuery,
  type BuiltTx,
  type Desk,
  type VaultLookup,
} from '@/features/desk/data-access/desk-api'
import { INK, SUB } from '@/features/desk/ui/desk-ui'
import { short } from '@/features/desk/ui/format'
import { confirmSignature, unconfirmed } from '@/features/desk/util/confirm-signature'
import { parseAmount } from '@/features/desk/util/parse-amount'
import { signBuilt } from '@/features/desk/util/sign-built'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { createSignInPayload } from '@/features/wallet/util/create-sign-in-payload'
import { createSignInSession } from '@/features/wallet/util/create-sign-in-session'
import { formatError } from '@/features/wallet/util/format-error'

// label: the action it came from, so only that action's panel shows it.
type Result = { ok: boolean; text: string; signature?: string; label?: string }
type Program = typeof TOKEN_PROGRAM_ADDRESS | typeof TOKEN_2022_PROGRAM_ADDRESS
type Run = (label: string, fn: () => Promise<Result>) => void
type Sheet = 'buyback' | 'burn' | 'giveup'
// Actions whose outcome shows in their own panel, not in the bar at the bottom.
const PANEL_ACTIONS = ['signin', 'lock', 'propose']
// The role of a wallet CoinGecko names as the creator but that holds no switch.
const CREATOR = 'creator (CoinGecko)'
export type Team = ReturnType<typeof useTeam>

// Ask before anything that moves money or can't be undone; resolves false on Cancel.
export const confirm = (title: string, body: string, action: string) =>
  new Promise<boolean>((resolve) =>
    Alert.alert(title, body, [
      { onPress: () => resolve(false), style: 'cancel', text: 'Cancel' },
      { onPress: () => resolve(true), style: 'destructive', text: action },
    ]),
  )

// Team state lives above the desk's views, so switching views never signs the team out.
export function useTeam(desk: Desk) {
  const wallet = useMobileWallet()
  const { account } = wallet
  const { cluster } = useAppCluster()
  const [signedIn, setSignedIn] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const running = useRef(false)
  // The wallet as of the latest render, for the sign-in fallback after a wallet visit.
  const latest = useRef(wallet)
  useEffect(() => {
    latest.current = wallet
  })
  const queryClient = useQueryClient()
  const { token, chain: mint } = desk
  const me = account?.address

  const roles = me
    ? [
        mint?.mintAuthority === me && 'mint switch',
        mint?.freezeAuthority === me && 'freeze switch',
        desk.team.includes(me) && mint?.mintAuthority !== me && mint?.freezeAuthority !== me && CREATOR,
      ].filter((r): r is string => !!r)
    : []

  async function run(label: string, fn: () => Promise<Result>) {
    // busy disables the buttons only after a render: a fast double tap mustn't visit the wallet twice.
    if (running.current) return
    running.current = true
    setBusy(label)
    setResult(null)
    try {
      const done = { ...(await fn()), label }
      setResult(done)
      // Anything but signing in can change the switches or the supply: show it now, not in a minute.
      if (done.ok && label !== 'signin') void refreshDesk(queryClient, token.mint).catch(() => {})
    } catch (e) {
      setResult({ label, ok: false, text: formatError(e), signature: (e as { signature?: string }).signature })
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  // Free and sends nothing: Sign In With Solana proves this phone controls the wallet.
  const signIn = () =>
    run('signin', async () => {
      const payload = createSignInPayload({
        account,
        cluster: cluster.id,
        session: createSignInSession(),
        statement: `Open the ${token.symbol || token.name} desk as its team.`,
      })
      try {
        // One wallet visit: a connect followed at once by a sign-in got the second one cancelled on first use.
        const out = await wallet.signIn(payload)
        // A wallet may answer with another account than the one connected before (Fake Wallet keeps one per
        // network); who signed is who's signed in, and `active` below still needs it to be the connected account.
        setSignedIn(out.account.address)
      } catch (e) {
        // Phantom and other wallets on the older protocol reconnect silently with the saved connection and skip the
        // sign-in, and the library says so. The connected wallet then signs the same text as a plain message, so
        // the account never changes (forgetting the connection made Fake Wallet hand out a new one).
        if (!(e instanceof Error && e.message === 'Sign in result not retrieved.')) throw e
        // Straight back from the wallet, a new visit at once can be cancelled; this also lets the saved account land.
        await new Promise((resolve) => setTimeout(resolve, 1000))
        const signer = latest.current.account
        if (!signer) throw e
        const text = `${payload.statement}\n\nWallet: ${signer.address}\nNonce: ${payload.nonce}\nIssued at: ${payload.issuedAt}`
        await latest.current.signMessages(new TextEncoder().encode(text))
        setSignedIn(signer.address)
      }
      return { ok: true, text: 'Signed in. Nothing was sent and nothing was spent.' }
    })

  async function send(instructions: Instruction[]) {
    const signature = await wallet.sendTransactions(instructions)
    // Read after the wallet returns: the transaction's blockhash is older than this one, so it can't still be
    // landing once this one has expired, however long the wallet took. Straight back from the wallet app,
    // Android can fail the first request, so it's retried, and a failure keeps the signature for the Solscan link.
    let lastValidBlockHeight: bigint | undefined
    for (let i = 0; lastValidBlockHeight == null; i++) {
      try {
        const { value } = await wallet.client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
        lastValidBlockHeight = value.lastValidBlockHeight
      } catch {
        if (i >= 2) throw unconfirmed(signature)
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }
    return confirmSignature({ lastValidBlockHeight, rpc: wallet.client.rpc, signature })
  }

  const program: Program = mint?.program === 'token-2022' ? TOKEN_2022_PROGRAM_ADDRESS : TOKEN_PROGRAM_ADDRESS

  const giveUp = (type: AuthorityType, what: string) =>
    run(what, async () => {
      const yes = await confirm(
        `Give up the ${what}?`,
        `This can never be undone. After it, nobody, including you, can ${type === AuthorityType.MintTokens ? 'print more' : 'freeze holders'} of ${token.symbol || 'this token'}.`,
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

  return {
    active: !!signedIn && signedIn === me,
    busy,
    giveUp,
    program,
    result,
    roles,
    run,
    send,
    signIn,
    signedIn,
  }
}

// The Team view: who you are to this token. The actions themselves sit in the bar at the bottom.
export function DeskFeatureTeam({ desk, team, vault }: { desk: Desk; team: Team; vault?: VaultLookup }) {
  const sym = desk.token.symbol || 'this token'
  // Once the switches sit in a vault, its members hold neither: membership is what makes them the team.
  const member = !!team.signedIn && !!vault?.vaults.some((v) => v.members.includes(team.signedIn!))
  // The same test the bar uses: Buy back is mainnet only.
  const canBuy = apiCluster(useAppCluster().cluster.id) !== 'solana:devnet'
  return (
    <View className="gap-3">
      {!team.active ? (
        <>
          <Text className={`text-base leading-6 ${INK}`}>
            Run {sym}? Sign in with the wallet that holds its switches or created it. Signing in is free and sends
            nothing.
          </Text>
          <Button isDisabled={!!team.busy} onPress={team.signIn}>
            <Button.Label>{team.busy === 'signin' ? 'Waiting for your wallet…' : 'Sign in as the team'}</Button.Label>
          </Button>
        </>
      ) : (
        <>
          <Text className={`text-base leading-6 ${INK}`}>
            {team.roles.length
              ? `Signed in as ${short(team.signedIn!)}: ${team.roles[0] === CREATOR ? 'CoinGecko lists you as its creator' : `you hold the ${team.roles.join(' and the ')}`}${member ? ', and you’re in its team vault' : ''}.`
              : member
                ? `Signed in as ${short(team.signedIn!)}: you’re a member of ${sym}'s team vault.`
                : `Signed in as ${short(team.signedIn!)}, which isn't one of ${sym}'s team wallets. ${canBuy ? 'Buyback works from any wallet; the switches' : 'The switches'} only answer to their holder.`}
          </Text>
          <Text className={`text-sm leading-5 ${SUB}`}>
            {canBuy ? 'Buy back, burn and give up' : 'Burn and give up'} sit in the bar at the bottom of the screen; the
            team vault is below.
          </Text>
        </>
      )}
      <KeysNote />
      <Status only={['signin']} team={team} />
    </View>
  )
}

// Shown under every view once the team is signed in.
export function TeamActionBar({ desk, team }: { desk: Desk; team: Team }) {
  return team.active ? <ActionBar desk={desk} team={team} /> : null
}

function ActionBar({ desk, team }: { desk: Desk; team: Team }) {
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const balance = useBalance(desk, team.program)
  const insets = useSafeAreaInsets()
  const { mutedColor } = useTheme()
  const canBurn = desk.chain?.decimals != null && !!balance.data && balance.data.raw > 0n
  const switches = team.roles.filter((r) => r !== CREATOR)
  // Jupiter routes only mainnet tokens; on devnet the button could only fail.
  const canBuy = apiCluster() !== 'solana:devnet'
  // With nothing to do and nothing to report (devnet, all locked), the bar would be an empty strip.
  const reports = [team.busy, team.result?.label].some((l) => !!l && !PANEL_ACTIONS.includes(l))
  const open = (s: Sheet) => setSheet(s)
  const close = () => setSheet(null)
  const title = {
    burn: `Burn ${desk.token.symbol || 'tokens'}`,
    buyback: `Buy back ${desk.token.symbol || 'tokens'}`,
    giveup: 'Give up a switch',
  }

  return (
    <>
      {canBuy || canBurn || switches.length || reports ? (
        <View className="gap-2 border-t border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-black">
          {/* The outcome of a trade stays in view even if the sheet was closed while it ran. */}
          {sheet ? null : <Status skip={PANEL_ACTIONS} team={team} />}
          <View className="flex-row gap-2">
            {canBuy ? (
              <View className="flex-1">
                <Button isDisabled={!!team.busy} onPress={() => open('buyback')}>
                  <Button.Label>Buy back</Button.Label>
                </Button>
              </View>
            ) : null}
            {canBurn ? (
              <View className={canBuy ? undefined : 'flex-1'}>
                <Button isDisabled={!!team.busy} onPress={() => open('burn')} variant="secondary">
                  <Button.Label>Burn</Button.Label>
                </Button>
              </View>
            ) : null}
            {switches.length ? (
              <View className={canBuy ? undefined : 'flex-1'}>
                <Button isDisabled={!!team.busy} onPress={() => open('giveup')} variant="secondary">
                  <Button.Label>Give up</Button.Label>
                </Button>
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      <Modal animationType="slide" onRequestClose={close} statusBarTranslucent transparent visible={!!sheet}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            className="bg-black/50"
            style={StyleSheet.absoluteFill}
            onPress={close}
          />
          <View
            className="gap-4 rounded-t-3xl bg-white px-5 pt-3 dark:bg-neutral-900"
            style={{ paddingBottom: insets.bottom + 20 }}
          >
            <View className="flex-row items-center">
              <Text accessibilityRole="header" className={`flex-1 text-lg font-semibold ${INK}`}>
                {sheet ? title[sheet] : ''}
              </Text>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                className="h-11 w-11 items-center justify-center"
                onPress={close}
              >
                <Ionicons color={mutedColor} name="close" size={24} />
              </Pressable>
            </View>
            {sheet === 'buyback' ? (
              <Buyback desk={desk} disabled={!!team.busy} refetch={() => void balance.refetch()} run={team.run} />
            ) : null}
            {sheet === 'burn' && canBurn ? (
              <Burn
                balance={balance.data!}
                desk={desk}
                disabled={!!team.busy}
                program={team.program}
                refetch={() => void balance.refetch()}
                run={team.run}
                send={team.send}
              />
            ) : null}
            {sheet === 'giveup' ? (
              <View className="gap-2">
                <Text className={`text-sm leading-5 ${SUB}`}>
                  Giving up a switch can never be undone. You’ll be asked to confirm before your wallet sees anything.
                </Text>
                {switches.includes('mint switch') ? (
                  <Button
                    isDisabled={!!team.busy}
                    onPress={() => team.giveUp(AuthorityType.MintTokens, 'mint switch')}
                    variant="outline"
                  >
                    <Button.Label>Give up the mint switch</Button.Label>
                  </Button>
                ) : null}
                {switches.includes('freeze switch') ? (
                  <Button
                    isDisabled={!!team.busy}
                    onPress={() => team.giveUp(AuthorityType.FreezeAccount, 'freeze switch')}
                    variant="outline"
                  >
                    <Button.Label>Give up the freeze switch</Button.Label>
                  </Button>
                ) : null}
              </View>
            ) : null}
            <KeysNote />
            <Status team={team} />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  )
}

export function useBalance(desk: Desk, program: Program) {
  const wallet = useMobileWallet()
  const owner = wallet.account!.address
  const { token } = desk
  return useQuery({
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
}

// The server's limit, checked here too so the button says no before a round trip.
const MAX_BUYBACK_SOL = 1000

function Buyback({ desk, disabled, refetch, run }: { desk: Desk; disabled: boolean; refetch: () => void; run: Run }) {
  const wallet = useMobileWallet()
  const [sol, setSol] = useState('0.05')
  const { token } = desk
  const sym = token.symbol || 'tokens'
  const decimals = desk.chain?.decimals
  const n = Number(sol)
  return (
    <View className="gap-3">
      <View className="flex-row items-center gap-2">
        <View className="flex-1">
          <Input
            accessibilityLabel="Amount of SOL to spend"
            editable={!disabled}
            keyboardType="decimal-pad"
            onChangeText={setSol}
            value={sol}
          />
        </View>
        <Text className={`text-base ${SUB}`}>SOL</Text>
      </View>
      {n > MAX_BUYBACK_SOL ? (
        <Text className="text-xs text-red-600 dark:text-red-400">Up to 1,000 SOL at a time.</Text>
      ) : null}
      {decimals == null ? (
        <Text className={`text-sm leading-5 ${SUB}`}>
          Couldn’t read the token from the chain, so the amount you’d get can’t be worked out. Close this and pull down
          to try again.
        </Text>
      ) : null}
      <Button
        isDisabled={disabled || decimals == null || !(n > 0 && n <= MAX_BUYBACK_SOL)}
        onPress={() =>
          run('buyback', async () => {
            const q = await get<
              Pick<BuiltTx, 'lastValidBlockHeight' | 'transaction'> & {
                outAmount: string
                priceImpactPct: number | null
              }
            >(`/api/buyback?mint=${token.mint}&wallet=${wallet.account!.address}&sol=${n}`)
            const tokens = Number(q.outAmount) / 10 ** decimals!
            // Jupiter can leave the impact out; the server then sends null.
            const impact =
              q.priceImpactPct == null ? 'price impact unknown' : `${q.priceImpactPct.toFixed(2)}% price impact`
            const yes = await confirm(
              'Buy back on mainnet?',
              `Spend ${sol} SOL for about ${tokens.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${sym} through Jupiter (${impact}). This is a real trade.`,
              'Buy',
            )
            if (!yes) return { ok: false, text: 'Cancelled. Nothing was sent.' }
            const sig = await signBuilt(wallet, q)
            refetch()
            return {
              ok: true,
              signature: sig,
              text: `Bought back about ${tokens.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${sym}.`,
            }
          })
        }
      >
        <Button.Label>Buy back with {sol || '0'} SOL</Button.Label>
      </Button>
      <Text className={`text-xs leading-4 ${SUB}`}>
        Powered by Jupiter. You see the amount and price impact before your wallet is asked to sign.
      </Text>
    </View>
  )
}

function Burn({
  balance,
  desk,
  disabled,
  program,
  refetch,
  run,
  send,
}: {
  balance: NonNullable<ReturnType<typeof useBalance>['data']>
  desk: Desk
  disabled: boolean
  program: Program
  refetch: () => void
  run: Run
  send: (ix: Instruction[]) => Promise<string>
}) {
  const wallet = useMobileWallet()
  const [amount, setAmount] = useState('')
  const owner = wallet.account!.address
  const { token } = desk
  const sym = token.symbol || 'tokens'
  const decimals = desk.chain!.decimals
  const raw = parseAmount(amount, decimals)
  const valid = raw != null && raw > 0n && raw <= balance.raw

  return (
    <View className="gap-3">
      <Text className={`text-sm ${SUB}`}>You hold {balance.ui}.</Text>
      <Input
        accessibilityLabel={`Amount of ${sym} to burn`}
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
              `Burn ${amount} ${sym}?`,
              'Burned tokens are destroyed forever and leave the supply.',
              'Burn',
            )
            if (!yes) return { ok: false, text: 'Cancelled. Nothing was sent.' }
            const ix = getBurnCheckedInstruction(
              {
                account: balance.ata,
                amount: raw!,
                authority: address(owner),
                decimals,
                mint: address(token.mint),
              },
              { programAddress: program },
            )
            const signature = await send([ix])
            refetch()
            return { ok: true, signature, text: `Burned ${amount} ${sym}.` }
          })
        }
        variant="outline"
      >
        <Button.Label>Burn</Button.Label>
      </Button>
    </View>
  )
}

export function KeysNote() {
  const { isDark } = useTheme()
  return (
    <View className="flex-row items-start gap-2">
      <Ionicons color={isDark ? '#34D399' : '#059669'} name="lock-closed" size={14} />
      <Text className={`flex-1 text-xs leading-4 ${SUB}`}>
        Your keys stay in your wallet. Token Desk can’t sign for you or move anything of yours: your wallet shows you
        every transaction before you approve it.
      </Text>
    </View>
  )
}

// only: the actions this spot reports; skip: those reported elsewhere. Neither: all of them.
export function Status({ only, skip, team }: { only?: string[]; skip?: string[]; team: Team }) {
  const mine = (label?: string | null) => !!label && (!only || only.includes(label)) && !(skip ?? []).includes(label)
  const busy = mine(team.busy) ? team.busy : null
  const result = team.result && mine(team.result.label) ? team.result : null
  return (
    <>
      {busy && busy !== 'signin' ? (
        <Text className={`text-sm ${SUB}`}>Waiting for your wallet and the chain…</Text>
      ) : null}
      {result ? (
        <View accessibilityLiveRegion="polite" className="gap-1">
          <Text
            className={
              result.ok ? 'text-sm text-emerald-700 dark:text-emerald-400' : 'text-sm text-red-600 dark:text-red-400'
            }
          >
            {result.text}
          </Text>
          {result.signature ? (
            <Pressable
              accessibilityRole="link"
              className="min-h-11 justify-center"
              onPress={() => Linking.openURL(`https://solscan.io/tx/${result.signature}${solscanQuery()}`)}
            >
              <Text className="text-sm text-blue-600 underline dark:text-blue-400">See it on Solscan</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </>
  )
}
