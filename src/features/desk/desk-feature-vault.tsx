import Ionicons from '@expo/vector-icons/Ionicons'
import type { UseQueryResult } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Input } from 'heroui-native/input'
import { useEffect, useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import {
  apiCluster,
  solscanQuery,
  post,
  type BuiltTx,
  type Desk,
  type ProposeAction,
  type TeamVault,
  type TokenLocks,
  type VaultLookup,
  type VaultProposal,
} from '@/features/desk/data-access/desk-api'
import { confirm, KeysNote, Status, useBalance, type Team } from '@/features/desk/desk-feature-team'
import { FindingRow, INK, Line, Loading, Muted, Panel, SUB } from '@/features/desk/ui/desk-ui'
import { count, pct, plural, short, usd } from '@/features/desk/ui/format'
import {
  amountText,
  dateText,
  isOpen,
  noticePhrase,
  noticeText,
  proposalText,
  RUN_MARGIN_SEC,
  shareText,
  statusText,
  tokensText,
  vaultSummary,
  vaultWeaknesses,
} from '@/features/desk/ui/vault-format'
import { parseAmount } from '@/features/desk/util/parse-amount'
import { signBuilt } from '@/features/desk/util/sign-built'
import { useTheme } from '@/features/shell/data-access/use-theme'

type Vault = UseQueryResult<VaultLookup, Error> & { refreshNow: () => Promise<unknown> }

// Seconds since 1970, refreshed twice a minute unless asked for more: enough for "can run in 3 h 12 min".
export function useNowSec(everySec = 30) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), everySec * 1000)
    return () => clearInterval(t)
  }, [everySec])
  return now
}

const solscan = (a: string) => Linking.openURL(`https://solscan.io/account/${a}${solscanQuery()}`)
const isAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim())

// --- What every holder sees, on every desk ---

// lockBelow: on the Team tab, where the lock form follows the card.
export function VaultCard({
  desk,
  lockBelow,
  team,
  vault,
}: {
  desk: Desk
  lockBelow?: boolean
  team?: Team
  vault: Vault
}) {
  // Every 5 s, so "Run it" shows within seconds of the notice ending (a minute on devnet), not up to 30 s late.
  const now = useNowSec(5)
  const sym = desk.token.symbol || 'this token'
  return (
    <Panel title="Team vault">
      {vault.isPending ? (
        <Loading />
      ) : !vault.data ? (
        <FindingRow
          finding={{ text: `Couldn’t check for a team vault: ${vault.error?.message ?? ''}`, tone: 'unknown' }}
        />
      ) : !vault.data.vaults.length ? (
        <>
          <Text className={`text-sm leading-5 ${INK}`}>
            Token Desk found no team vault for {sym}. Team tokens can move at any time, with no notice to holders.
          </Text>
          <Muted>
            Token Desk looks for a Squads vault made by {sym}’s team wallets (
            {vault.data.checked.map(short).join(', ') || 'none known'}).
            {team?.active && lockBelow ? ' You can lock yours below.' : ''}
          </Muted>
        </>
      ) : (
        vault.data.vaults.map((v) => (
          <OneVault desk={desk} key={v.multisig} now={now} team={team} v={v} vault={vault} />
        ))
      )}
    </Panel>
  )
}

// Streamflow and Jupiter Lock: tokens held back until a date. Shown beside the vault, because a lock and a vault
// protect holders differently: a lock releases everything at once on its date; a vault gives notice every time.
// Who holds the token, with the team's wallets and vault picked out: team tokens outside a vault can move with no
// notice, and that is what a holder most needs to see next to the vault.
export function HoldersCard({ desk, vault }: { desk: Desk; vault: Vault }) {
  const list = desk.topHolders
  if (list === undefined) return null
  const vaults = new Set(vault.data?.vaults.map((v) => v.vault) ?? [])
  const team = new Set(desk.team)
  const tag = (a: string) => (vaults.has(a) ? 'Team vault' : team.has(a) ? 'Team wallet' : null)
  const outside = (list ?? []).filter((h) => team.has(h.address) && !vaults.has(h.address))
  const outsidePct = outside.reduce((s, h) => s + (h.pct ?? 0), 0)
  return (
    <Panel title="Top holders">
      {!list ? (
        <FindingRow finding={{ text: 'Couldn’t check the named top holders', tone: 'unknown' }} />
      ) : !list.length ? (
        <Muted>CoinGecko lists no holders for this token yet.</Muted>
      ) : (
        <>
          {outside.length ? (
            <Line
              good={false}
              text={`Known team wallets in the top 20 hold ${pct(outsidePct, 2)} of the supply outside any vault: that can move with no notice`}
            />
          ) : null}
          {list.slice(0, 10).map((h) => {
            const t = tag(h.address)
            // CoinGecko names unknown holders "Wallet 3": a placeholder, not a label worth showing.
            const label = h.label && !/^wallet \d+$/i.test(h.label) ? h.label : null
            return (
              <Pressable
                accessibilityHint="Opens the wallet on Solscan"
                accessibilityLabel={`Holder ${h.rank}, ${t ?? label ?? short(h.address)}, ${pct(h.pct, 2)} of the supply`}
                accessibilityRole="button"
                className="min-h-11 flex-row items-center gap-3 py-1"
                key={h.address}
                onPress={() => solscan(h.address)}
              >
                <Text className={`w-6 text-xs ${SUB}`}>{h.rank}</Text>
                <View className="flex-1">
                  <Text className={`font-mono text-sm ${INK}`}>{short(h.address)}</Text>
                  {t || label ? (
                    <Text
                      className={t ? 'text-xs font-semibold text-amber-700 dark:text-amber-400' : `text-xs ${SUB}`}
                      numberOfLines={1}
                    >
                      {t ?? label}
                    </Text>
                  ) : null}
                </View>
                <View className="items-end">
                  <Text className={`text-sm font-semibold ${INK}`}>{pct(h.pct, 2)}</Text>
                  <Text className={`text-xs ${SUB}`}>{usd(h.valueUsd)}</Text>
                </View>
              </Pressable>
            )
          })}
          <Muted>
            The {plural(Math.min(list.length, 10), 'largest holder', 'largest holders')} from CoinGecko. “Team” tags
            come from who holds the switches, who created the token, and its team vault.
          </Muted>
        </>
      )}
    </Panel>
  )
}

export function LocksCard({ desk, locks }: { desk: Desk; locks: UseQueryResult<TokenLocks, Error> }) {
  return (
    <Panel title="Locks">
      {locks.isPending ? (
        <Loading />
      ) : !locks.data ? (
        <FindingRow
          finding={{
            text: `Couldn’t check Streamflow and Jupiter locks: ${locks.error?.message ?? ''}`,
            tone: 'unknown',
          }}
        />
      ) : (
        <LocksBody desk={desk} l={locks.data} />
      )}
      <Muted>
        {locks.data?.sources.some((s) => s.status === 'ok')
          ? `Searched ${locks.data.sources
              .filter((s) => s.status === 'ok')
              .map((s) => s.name)
              .join(' and ')}. `
          : ''}
        A lock releases its tokens on a fixed schedule, with no notice. A team vault gives notice before every move.
      </Muted>
    </Panel>
  )
}

const DAY = 86_400

function LocksBody({ desk, l }: { desk: Desk; l: TokenLocks }) {
  const now = useNowSec()
  const sym = desk.token.symbol || 'tokens'
  const amount = (raw: string) => `${tokensText(raw, desk)}${shareText(raw, desk)}`
  const read = l.sources.filter((s) => s.status === 'ok').map((s) => s.name)
  // With a source unread, every figure covers only the locks that were read: no passes, and said so.
  const partial = read.length < l.sources.length
  const within = partial ? ` in the ${read.join(' and ')} locks read` : ''
  const share =
    l.lockedPct == null
      ? amount(l.locked).replace(/^a/, 'A')
      : `${l.lockedPct < 0.01 ? 'Under 0.01' : l.lockedPct.toLocaleString('en-US', { maximumFractionDigits: 2 })}% of the supply`
  return (
    <>
      {l.sources
        .filter((s) => s.status !== 'ok')
        .map((s) => (
          <FindingRow
            finding={{
              text:
                s.status === 'too many'
                  ? `${s.name}: ${count(s.found)} locks, too many to total here`
                  : `Couldn’t check ${s.name} locks`,
              tone: 'unknown',
            }}
            key={s.name}
          />
        ))}
      {!read.length ? null : l.count === 0 ? (
        <FindingRow
          finding={{
            text: `No ${read.join(' or ')} lock holds ${sym} right now`,
            tone: partial ? 'unknown' : 'info',
          }}
        />
      ) : (
        <>
          <Text className={`text-base leading-6 ${INK}`}>
            {partial ? `In ${read.join(' and ')} alone, ${share.replace(/^[UA]/, (c) => c.toLowerCase())}` : share} is
            locked in {plural(l.count, 'lock', 'locks')}.
          </Text>
          <FindingRow
            finding={
              l.nextUnlock
                ? {
                    // Within a month is worth a holder's attention; later is just a date.
                    text: `Next unlock: ${amount(l.nextUnlock.raw)} on ${dateText(l.nextUnlock.at)}`,
                    tone: l.nextUnlock.at - now < 30 * DAY ? 'warn' : 'info',
                  }
                : { text: `No unlock of 0.01% of the supply or more is coming${within}`, tone: partial ? 'info' : 'ok' }
            }
          />
          {l.allUnlockedAt ? (
            <FindingRow
              finding={{ text: `Everything${within} is unlocked by ${dateText(l.allUnlockedAt)}`, tone: 'info' }}
            />
          ) : l.neverUnlock ? (
            <FindingRow
              finding={{
                text: `${plural(l.neverUnlock, 'lock never fully unlocks', 'locks never fully unlock')}`,
                tone: 'info',
              }}
            />
          ) : null}
          {l.cancelable.count ? (
            <Line
              good={false}
              text={`${plural(l.cancelable.count, 'lock', 'locks')} holding ${amount(l.cancelable.raw)} can be cancelled by whoever made ${l.cancelable.count === 1 ? 'it' : 'them'}: those tokens can come back early`}
            />
          ) : partial ? (
            <FindingRow finding={{ text: `None of the locks read can be cancelled early`, tone: 'info' }} />
          ) : (
            <Line good text="None of them can be cancelled early by whoever made them" />
          )}
          {l.count > l.biggest.length ? (
            <Text className={`pt-1 text-sm font-semibold ${INK}`}>Biggest locks</Text>
          ) : null}
          {l.biggest.map((b) => (
            <Pressable
              accessibilityHint="Opens the lock on Solscan"
              accessibilityRole="button"
              className="min-h-11 justify-center"
              key={b.address}
              onPress={() => solscan(b.address)}
            >
              <Text className={`text-sm ${INK}`}>
                {tokensText(b.raw, desk).replace(/^a/, 'A')}{' '}
                <Text className={`text-xs ${SUB}`}>
                  {b.source} {b.kind} · {b.until >= 32_503_680_000 ? 'never unlocks' : `until ${dateText(b.until)}`}
                  {b.cancelable ? ' · can be cancelled' : ''}
                </Text>
              </Text>
            </Pressable>
          ))}
        </>
      )}
    </>
  )
}

function OneVault({ desk, now, team, v, vault }: { desk: Desk; now: number; team?: Team; v: TeamVault; vault: Vault }) {
  const me = team?.active ? team.signedIn : null
  const member = !!me && v.members.includes(me)
  return (
    <View className="gap-3">
      <Text className={`text-base leading-6 ${INK}`}>{vaultSummary(v, desk)}.</Text>
      {vaultWeaknesses(v).map((w) => (
        <Line good={false} key={w} text={w.replace(/^./, (c) => c.toUpperCase())} />
      ))}
      {v.switches.mint ? (
        <Line good text="It holds the mint switch: printing more needs the same approvals and notice" />
      ) : null}
      {v.switches.freeze ? (
        <Line good text="It holds the freeze switch: freezing a holder needs the same approvals and notice" />
      ) : null}
      {v.proposals.length ? (
        v.proposals.map((p) => (
          <ProposalRow desk={desk} key={p.index} member={member} now={now} p={p} team={team} v={v} vault={vault} />
        ))
      ) : (
        <Line good text="Nothing is planned: no move has been proposed" />
      )}
      <Muted>
        Token Desk sees only what is in the vault: team tokens kept in other wallets can still move without notice.
      </Muted>
      <Pressable accessibilityRole="link" className="min-h-11 justify-center" onPress={() => solscan(v.vault)}>
        <Text className={`text-xs ${SUB}`}>
          Team wallets {v.members.map(short).join(', ')} · Squads v4 vault{' '}
          <Text className="text-blue-600 underline dark:text-blue-400">{short(v.vault)}</Text>
        </Text>
      </Pressable>
    </View>
  )
}

function ProposalRow({
  desk,
  member,
  now,
  p,
  team,
  v,
  vault,
}: {
  desk: Desk
  member: boolean
  now: number
  p: VaultProposal
  team?: Team
  v: TeamVault
  vault: Vault
}) {
  const wallet = useMobileWallet()
  const { isDark, mutedColor } = useTheme()
  const open = isOpen(p)
  const me = team?.signedIn ?? ''
  const voted = p.approvals.includes(me) || p.rejections.includes(me)
  const canRun = p.status === 'approved' && (p.readyAt ?? Infinity) + RUN_MARGIN_SEC <= now
  const moving = p.actions.some((a) => a.kind === 'move')
  const sym = desk.token.symbol || 'this token'

  const act = (what: 'approve' | 'reject' | 'execute') =>
    team!.run(what, async () => {
      const text = proposalText(p, desk)
      const yes = await confirm(
        what === 'execute' ? 'Run it now?' : what === 'approve' ? 'Approve this move?' : 'Reject this move?',
        what === 'approve' && v.noticeSec
          ? `${text}. If this is the last approval needed, the ${noticeText(v.noticeSec)} notice starts now and holders see the countdown.`
          : `${text}.`,
        what === 'execute' ? 'Run' : what === 'approve' ? 'Approve' : 'Reject',
      )
      if (!yes) return { ok: false, text: 'Cancelled. Nothing was sent.' }
      const body = { index: p.index, member: me, multisig: v.multisig, vote: what }
      const built = await post<BuiltTx>(
        `/api/vault/${what === 'execute' ? 'execute' : 'vote'}?mint=${desk.token.mint}`,
        body,
      )
      const signature = await signBuilt(wallet, built)
      vault.refreshNow().catch(() => {})
      return {
        ok: true,
        signature,
        text: what === 'execute' ? 'Done: it ran.' : what === 'approve' ? 'Approved.' : 'Rejected.',
      }
    })

  return (
    <View className="gap-2 rounded-xl bg-white p-3 dark:bg-neutral-800">
      <View className="flex-row items-start gap-2">
        <Ionicons
          color={open ? (isDark ? '#FBBF24' : '#B45309') : mutedColor}
          name={open ? 'time-outline' : p.status === 'executed' ? 'checkmark-done' : 'close-circle-outline'}
          size={18}
        />
        <View className="flex-1 gap-0.5">
          <Text className={`text-sm font-semibold leading-5 ${INK}`}>{proposalText(p, desk)}</Text>
          <Text className={`text-xs leading-4 ${SUB}`}>{statusText(p, v, now)}</Text>
          {open && moving ? (
            <Text className={`text-xs leading-4 ${SUB}`}>
              {p.impact?.costPct != null
                ? `Selling it all at once would cost about ${pct(p.impact.costPct)} of its ${usd(p.impact.usd)} value.`
                : `Couldn’t check what selling it would cost${p.impact?.usd == null ? `: no market price for ${sym} yet` : ''}.`}
            </Text>
          ) : null}
        </View>
      </View>
      {member && open && team ? (
        <View className="flex-row gap-2">
          {p.status === 'active' && !voted ? (
            <>
              <View className="flex-1">
                <Button isDisabled={!!team.busy} onPress={() => act('approve')} size="sm">
                  <Button.Label>Approve</Button.Label>
                </Button>
              </View>
              <View className="flex-1">
                <Button isDisabled={!!team.busy} onPress={() => act('reject')} size="sm" variant="secondary">
                  <Button.Label>Reject</Button.Label>
                </Button>
              </View>
            </>
          ) : null}
          {canRun ? (
            <View className="flex-1">
              <Button isDisabled={!!team.busy} onPress={() => act('execute')} size="sm">
                <Button.Label>Run it</Button.Label>
              </Button>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

// --- The team's side, on the Team tab once signed in ---

export function VaultTeam({ desk, team, vault }: { desk: Desk; team: Team; vault: Vault }) {
  const me = team.signedIn!
  // A wallet has one vault for good: any lock adds to it under its existing rules.
  const mine = vault.data?.own ?? undefined
  const memberOf =
    vault.data?.vaults.find((v) => v.members.includes(me)) ?? (mine?.members.includes(me) ? mine : undefined)
  if (!vault.data) return null
  // Amounts need the token's decimals: without the chain read they'd be off by a factor of 10 for each one.
  if (!desk.chain)
    return (
      <Panel title="Lock or propose">
        <Muted>Couldn’t read the token from the chain, so amounts can’t be worked out. Pull down to try again.</Muted>
      </Panel>
    )
  return (
    <>
      {memberOf ? <ProposeForm desk={desk} team={team} v={memberOf} vault={vault} /> : null}
      <LockForm desk={desk} existing={mine} team={team} vault={vault} />
    </>
  )
}

const NOTICES: [number, string][] = [
  [3600, '1 hour'],
  [86_400, '24 hours'],
  [7 * 86_400, '7 days'],
]
// Short notices protect no one, so they're test-network only; a minute is enough to watch the whole flow.
const DEVNET_NOTICES: [number, string][] = [[60, '1 min (test)'], [600, '10 min (test)'], ...NOTICES]

// An on/off option, drawn as a checkbox so it doesn't read as another button.
function Check({
  disabled,
  label,
  on,
  onPress,
}: {
  disabled?: boolean
  label: string
  on: boolean
  onPress: () => void
}) {
  const { mutedColor, tintColor } = useTheme()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled }}
      className="min-h-11 flex-row items-center gap-3"
      disabled={disabled}
      onPress={onPress}
    >
      <Ionicons color={on ? tintColor : mutedColor} name={on ? 'checkbox' : 'square-outline'} size={22} />
      <Text className={`flex-1 text-sm ${INK}`}>{label}</Text>
    </Pressable>
  )
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      className={
        on
          ? 'min-h-11 justify-center rounded-full bg-blue-600 px-4 dark:bg-blue-500'
          : 'min-h-11 justify-center rounded-full bg-white px-4 dark:bg-neutral-800'
      }
      onPress={onPress}
    >
      <Text className={on ? 'text-sm font-semibold text-white' : `text-sm ${INK}`}>{label}</Text>
    </Pressable>
  )
}

function LockForm({ desk, existing, team, vault }: { desk: Desk; existing?: TeamVault; team: Team; vault: Vault }) {
  const wallet = useMobileWallet()
  const balance = useBalance(desk, team.program)
  const me = team.signedIn!
  const [others, setOthers] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [threshold, setThreshold] = useState(2)
  const devnet = apiCluster(useAppCluster().cluster.id) === 'solana:devnet'
  const notices = devnet ? DEVNET_NOTICES : NOTICES
  const [picked, setNotice] = useState<number | null>(null)
  // A vault's rules are fixed once made, so on devnet start at a minute: a tester who skips the chip can still run.
  // Until a pick, and for a pick the network doesn't offer, the default follows the network.
  const notice = picked != null && notices.some(([sec]) => sec === picked) ? picked : devnet ? 60 : 86_400
  const [amount, setAmount] = useState('')
  const [lockMint, setLockMint] = useState(false)
  const [lockFreeze, setLockFreeze] = useState(false)
  const dec = desk.chain!.decimals // VaultTeam shows this form only once the chain is read
  const sym = desk.token.symbol || 'tokens'
  const members = [me, ...others]
  const need = Math.min(threshold, members.length)
  const holdsMint = desk.chain?.mintAuthority === me
  const holdsFreeze = desk.chain?.freezeAuthority === me
  // Once a lock hands a switch to the vault, its box hides: a tick left over must not go out with the next lock.
  const wantMint = lockMint && holdsMint
  const wantFreeze = lockFreeze && holdsFreeze
  const raw = amount.trim() ? parseAmount(amount, dec) : 0n
  const tooMuch = raw != null && balance.data != null && raw > balance.data.raw
  const valid = raw != null && !tooMuch && (raw > 0n || wantMint || wantFreeze)

  // A vault can't hold anything of this token without tokens or switches to put in.
  if (!holdsMint && !holdsFreeze && balance.data?.raw === 0n) return null

  const addMember = () => {
    const a = draft.trim()
    if (isAddress(a) && !members.includes(a) && members.length < 5) setOthers([...others, a])
    setDraft('')
  }

  const lock = () =>
    team.run('lock', async () => {
      const what = [
        raw && raw > 0n ? `${amountText(raw, dec)} ${sym}` : null,
        wantMint ? 'the mint switch' : null,
        wantFreeze ? 'the freeze switch' : null,
      ]
        .filter(Boolean)
        .join(' and ')
      const rules = existing
        ? `the vault’s rules: ${existing.threshold} of ${existing.members.length} wallets and ${noticePhrase(existing.noticeSec)}`
        : `${need} of ${members.length} wallets and ${noticePhrase(notice, 'public notice')}`
      const yes = await confirm(
        existing ? 'Add to the team vault?' : 'Lock in a team vault?',
        `${what} go${what.includes(' and ') ? '' : 'es'} into a Squads vault. Moving ${what.includes(' and ') ? 'them' : 'it'} out needs ${rules}. ${
          (existing ? existing.threshold : need) >= 2
            ? 'You can’t take it back alone.'
            : 'With 1 approval, any one team wallet can move it after the notice.'
        }`,
        'Lock',
      )
      if (!yes) return { ok: false, text: 'Cancelled. Nothing was sent.' }
      const built = await post<BuiltTx>(`/api/vault/lock?mint=${desk.token.mint}`, {
        amount: (raw ?? 0n).toString(),
        creator: me,
        switches: { freeze: wantFreeze, mint: wantMint },
        // Rules only for a new vault: an existing one keeps its own, and the API refuses a mismatch.
        ...(existing ? {} : { members, noticeSec: notice, threshold: need }),
      })
      const signature = await signBuilt(wallet, built)
      setAmount('')
      setLockMint(false)
      setLockFreeze(false)
      void balance.refetch()
      vault.refreshNow().catch(() => {})
      // Holders find a vault through the token's team wallets, or a switch it holds; say so when neither applies.
      return {
        ok: true,
        signature,
        text:
          wantMint || wantFreeze || desk.team.includes(me) || existing
            ? `Locked. Every holder now sees the vault on ${sym}’s desk.`
            : `Locked. Holders find this vault on ${sym}’s desk only once it holds a switch or a team wallet made it.`,
      }
    })

  return (
    <Panel title={existing ? 'Add to your team vault' : 'Lock your team tokens'}>
      {!existing ? (
        <>
          <Text className={`text-sm leading-5 ${INK}`}>
            Put your {sym} and switches in a Squads vault. After that they move only when enough team wallets approve,
            and only after a public notice, shown with a countdown on the token’s desk.
          </Text>
          <Text className={`text-xs font-semibold ${SUB}`}>Team wallets</Text>
          {members.map((m) => (
            <View className="flex-row items-center gap-2" key={m}>
              <Text className={`flex-1 font-mono text-sm ${INK}`}>
                {short(m)}
                {m === me ? ' (you)' : ''}
              </Text>
              {m !== me ? (
                <Pressable
                  accessibilityLabel={`Remove ${short(m)}`}
                  accessibilityRole="button"
                  className="h-11 w-11 items-center justify-center"
                  onPress={() => setOthers(others.filter((o) => o !== m))}
                >
                  <Ionicons color="#A3A3A3" name="close" size={18} />
                </Pressable>
              ) : null}
            </View>
          ))}
          {members.length < 5 ? (
            <View className="flex-row items-center gap-2">
              <View className="flex-1">
                <Input
                  accessibilityLabel="Another team wallet address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={setDraft}
                  onSubmitEditing={addMember}
                  placeholder="Paste a teammate’s wallet"
                  value={draft}
                />
              </View>
              <Button isDisabled={!isAddress(draft)} onPress={addMember} size="sm" variant="secondary">
                <Button.Label>Add</Button.Label>
              </Button>
            </View>
          ) : null}
          <Text className={`text-xs font-semibold ${SUB}`}>Approvals needed to move anything</Text>
          <View className="flex-row flex-wrap gap-2">
            {members.map((_, i) => (
              <Chip
                key={i}
                label={`${i + 1} of ${members.length}`}
                on={need === i + 1}
                onPress={() => setThreshold(i + 1)}
              />
            ))}
          </View>
          <Text className={`text-xs font-semibold ${SUB}`}>Public notice before it runs</Text>
          <View className="flex-row flex-wrap gap-2">
            {notices.map(([sec, label]) => (
              <Chip key={sec} label={label} on={notice === sec} onPress={() => setNotice(sec)} />
            ))}
          </View>
          {need === 1 ? (
            <Text className="text-xs leading-4 text-amber-700 dark:text-amber-400">
              With 1 approval, any one wallet can move everything after the notice. Holders will see that.
            </Text>
          ) : null}
        </>
      ) : null}
      <Text className={`text-xs font-semibold ${SUB}`}>
        {sym} to lock{balance.data ? ` (you hold ${amountText(balance.data.raw, dec)})` : ''}
      </Text>
      <View className="flex-row items-center gap-2">
        <View className="flex-1">
          <Input
            accessibilityLabel={`Amount of ${sym} to lock`}
            keyboardType="decimal-pad"
            onChangeText={setAmount}
            placeholder="0"
            value={amount}
          />
        </View>
        {balance.data && balance.data.raw > 0n ? (
          <Button onPress={() => setAmount(balance.data!.ui)} size="sm" variant="secondary">
            <Button.Label>All</Button.Label>
          </Button>
        ) : null}
      </View>
      {tooMuch ? <Text className="text-xs text-red-600 dark:text-red-400">That’s more than you hold.</Text> : null}
      {holdsMint ? (
        <Check
          disabled={!!team.busy}
          label="Also lock the mint switch"
          on={lockMint}
          onPress={() => setLockMint(!lockMint)}
        />
      ) : null}
      {holdsFreeze ? (
        <Check
          disabled={!!team.busy}
          label="Also lock the freeze switch"
          on={lockFreeze}
          onPress={() => setLockFreeze(!lockFreeze)}
        />
      ) : null}
      <Button isDisabled={!!team.busy || !valid} onPress={lock}>
        <Button.Label>{existing ? 'Add to the vault' : 'Lock in a team vault'}</Button.Label>
      </Button>
      <KeysNote />
      <Status only={['lock']} team={team} />
    </Panel>
  )
}

type Kind = 'move' | 'burn' | 'mint' | 'giveUpMint' | 'giveUpFreeze'

function ProposeForm({ desk, team, v, vault }: { desk: Desk; team: Team; v: TeamVault; vault: Vault }) {
  const wallet = useMobileWallet()
  const me = team.signedIn!
  const [picked, setKind] = useState<Kind>('move')
  const [amount, setAmount] = useState('')
  const [to, setTo] = useState(me)
  const dec = desk.chain!.decimals // VaultTeam shows this form only once the chain is read
  const sym = desk.token.symbol || 'tokens'
  const kinds: [Kind, string][] = [
    ['move', 'Move tokens'],
    ['burn', 'Burn'],
    ...(v.switches.mint ? ([['mint', 'Print more']] as [Kind, string][]) : []),
    ...(v.switches.mint ? ([['giveUpMint', 'Give up mint switch']] as [Kind, string][]) : []),
    ...(v.switches.freeze ? ([['giveUpFreeze', 'Give up freeze switch']] as [Kind, string][]) : []),
  ]
  // The vault can lose a switch while this is open (giving up the mint switch takes "Print more" with it).
  const kind = kinds.some(([k]) => k === picked) ? picked : 'move'
  const raw = parseAmount(amount, dec)
  const needsAmount = kind === 'move' || kind === 'burn' || kind === 'mint'
  const needsTo = kind === 'move' || kind === 'mint'
  const overVault = (kind === 'move' || kind === 'burn') && raw != null && raw > BigInt(v.holds)
  const valid = (!needsAmount || (raw != null && raw > 0n && !overVault)) && (!needsTo || isAddress(to))

  const propose = () =>
    team.run('propose', async () => {
      const action: ProposeAction =
        kind === 'giveUpMint'
          ? { kind: 'giveUp', which: 'mint' }
          : kind === 'giveUpFreeze'
            ? { kind: 'giveUp', which: 'freeze' }
            : kind === 'burn'
              ? { amount: raw!.toString(), kind: 'burn' }
              : { amount: raw!.toString(), kind, to: to.trim() }
      const yes = await confirm(
        'Propose this to the team?',
        `It shows on the vault card on ${sym}’s desk right away. It runs only after ${v.threshold} of ${v.members.length} team wallets approve (yours counts now) and ${noticePhrase(v.noticeSec)}.`,
        'Propose',
      )
      if (!yes) return { ok: false, text: 'Cancelled. Nothing was sent.' }
      const built = await post<BuiltTx>(`/api/vault/propose?mint=${desk.token.mint}`, {
        action,
        creator: me,
        multisig: v.multisig,
      })
      const signature = await signBuilt(wallet, built)
      setAmount('')
      vault.refreshNow().catch(() => {})
      return { ok: true, signature, text: 'Proposed, with your approval. Holders see it now.' }
    })

  return (
    <Panel title="Propose a move">
      <View className="flex-row flex-wrap gap-2">
        {kinds.map(([k, label]) => (
          <Chip key={k} label={label} on={kind === k} onPress={() => setKind(k)} />
        ))}
      </View>
      {needsAmount ? (
        <>
          <Text className={`text-xs font-semibold ${SUB}`}>
            {kind === 'mint' ? `New ${sym} to print` : `${sym} (the vault holds ${amountText(v.holds, dec)})`}
          </Text>
          <Input
            accessibilityLabel={`Amount of ${sym}`}
            keyboardType="decimal-pad"
            onChangeText={setAmount}
            placeholder="0"
            value={amount}
          />
          {overVault ? (
            <Text className="text-xs text-red-600 dark:text-red-400">The vault doesn’t hold that much.</Text>
          ) : null}
        </>
      ) : null}
      {needsTo ? (
        <>
          <Text className={`text-xs font-semibold ${SUB}`}>To wallet</Text>
          <Input
            accessibilityLabel="Receiving wallet address"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setTo}
            value={to}
          />
        </>
      ) : null}
      <Button isDisabled={!!team.busy || !valid} onPress={propose}>
        <Button.Label>Propose</Button.Label>
      </Button>
      <Status only={['propose']} team={team} />
    </Panel>
  )
}
