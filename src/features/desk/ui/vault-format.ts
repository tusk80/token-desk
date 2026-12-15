import type { Desk, TeamVault, VaultAction, VaultLookup, VaultProposal } from '../data-access/desk-api'
import type { Finding } from './findings'
import { plural, short } from './format'

// A vault, a proposal and its countdown in words: one source for the desk card and the alerts.

// The chain's clock can run behind the phone's, and Squads refuses a run before the chain says the notice is over.
export const RUN_MARGIN_SEC = 15

export function noticeText(sec: number) {
  if (sec === 0) return 'no notice'
  if (sec < 3600) return plural(Math.round(sec / 60), 'minute', 'minutes')
  if (sec < 2 * 86_400) return plural(Math.round(sec / 3600), 'hour', 'hours')
  return plural(Math.round(sec / 86_400), 'day', 'days')
}

// "24 hours of notice", and plain "no notice" for a vault without one, never "no notice of notice".
export const noticePhrase = (sec: number, what = 'notice') =>
  sec === 0 ? 'no notice' : `${noticeText(sec)} of ${what}`

export function durationText(sec: number) {
  if (sec < 60) return 'under a minute'
  const min = Math.round(sec / 60)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 48 ? `${h} h ${min % 60} min` : `${Math.round(h / 24)} days`
}

// Raw units to a readable amount. Display only: a Number is fine for reading, never for sending.
export function amountText(raw: string | bigint, decimals: number) {
  return (Number(raw) / 10 ** decimals).toLocaleString('en-US', { maximumFractionDigits: 2 })
}

// Raw units need the token's decimals: without the chain read, a guess would be off by a factor of 10 for each.
export const tokensText = (raw: string, desk: Desk, what = desk.token.symbol || 'tokens') =>
  desk.chain ? `${amountText(raw, desk.chain.decimals)} ${what}` : `an amount of ${what} that Token Desk can’t read yet`

export function shareText(raw: string, desk: Desk) {
  const supply = desk.chain?.supply ? BigInt(desk.chain.supply) : 0n
  if (!supply) return ''
  const bp = Number((BigInt(raw) * 10_000n) / supply) // basis points, so tiny shares don't read as 0%
  return ` (${bp < 1 ? 'under 0.01' : (bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}% of supply)`
}

export const dateText = (sec: number) =>
  new Date(sec * 1000).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

export function actionText(a: VaultAction, desk: Desk) {
  const sym = desk.token.symbol || 'tokens'
  switch (a.kind) {
    case 'move':
      return `Move ${tokensText(a.amount, desk)}${shareText(a.amount, desk)}${a.to ? ` to ${short(a.to)}` : ''}`
    case 'burn':
      return `Burn ${tokensText(a.amount, desk)}${shareText(a.amount, desk)}`
    case 'mint':
      return `Print ${tokensText(a.amount, desk, `new ${sym}`)}${a.to ? ` to ${short(a.to)}` : ''}`
    case 'switch':
      return a.to ? `Hand the ${a.which} switch to ${short(a.to)}` : `Give up the ${a.which} switch for good`
    case 'rules':
      return a.change === 'notice'
        ? `Change the vault’s notice to ${noticeText(Number(a.value))}`
        : a.change === 'threshold'
          ? `Change the approvals needed to ${a.value}`
          : a.change === 'addMember'
            ? `Add ${a.value ? short(a.value) : 'a wallet'} to the team`
            : a.change === 'removeMember'
              ? `Remove ${a.value ? short(a.value) : 'a wallet'} from the team`
              : a.change === 'spendingLimit'
                ? 'Change a spending limit: it lets a wallet move tokens without a vote or notice'
                : 'Change the vault’s rules'
    default:
      return 'Do something Token Desk can’t read: check it on Squads before it runs'
  }
}

export function proposalText(p: VaultProposal, desk: Desk) {
  return p.actions.map((a) => actionText(a, desk)).join('; ')
}

export function statusText(p: VaultProposal, v: TeamVault, nowSec: number) {
  switch (p.status) {
    case 'active': {
      const left = v.threshold - p.approvals.length
      return `${p.approvals.length} of ${v.threshold} approvals: needs ${left} more, then ${noticePhrase(v.noticeSec)}`
    }
    case 'approved':
      return p.readyAt != null && p.readyAt + RUN_MARGIN_SEC > nowSec
        ? `Approved: can run in ${durationText(p.readyAt + RUN_MARGIN_SEC - nowSec)}`
        : 'Approved: can run now'
    case 'executing':
      return 'Running'
    case 'executed':
      return 'Done'
    case 'rejected':
      return 'Stopped: the team rejected it'
    case 'cancelled':
      return 'Cancelled'
    default:
      return 'Draft: not proposed yet'
  }
}

export const isOpen = (p: VaultProposal) => p.status === 'active' || p.status === 'approved' || p.status === 'draft'

// What weakens a vault, in words. Empty = it does what holders would assume.
export function vaultWeaknesses(v: TeamVault) {
  return [
    v.rulesKey ? `one wallet (${short(v.rulesKey)}) can change its rules at any time, with no vote or notice` : null,
    v.threshold < 2 ? 'a single wallet can approve a move' : null,
    v.noticeSec === 0 ? 'there is no notice before a move runs' : null,
  ].filter((w): w is string => !!w)
}

export function vaultSummary(v: TeamVault, desk: Desk) {
  const locked =
    v.sharePct != null
      ? `${v.sharePct.toLocaleString('en-US', { maximumFractionDigits: 2 })}% of the supply`
      : tokensText(v.holds, desk).replace(/^a/, 'A')
  return `${locked} is in a team vault: moving it needs ${v.threshold} of ${plural(v.members.length, 'team wallet', 'team wallets')} and ${noticePhrase(v.noticeSec, 'public notice')}`
}

// The vault as desk findings, beside the market ones. No vault is a fact worth knowing, not a warning.
export function vaultFindings(lookup: VaultLookup | undefined, desk: Desk, nowSec: number): Finding[] {
  if (!lookup) return []
  if (!lookup.vaults.length)
    return [
      {
        label: 'No team vault',
        text: `No team vault found for ${desk.token.symbol || 'this token'}: team tokens can move without notice`,
        tone: 'info',
      },
    ]
  return lookup.vaults.flatMap((v): Finding[] => {
    const open = v.proposals.filter(isOpen)
    const weak = vaultWeaknesses(v)
    const share =
      v.sharePct != null ? `: ${v.sharePct.toLocaleString('en-US', { maximumFractionDigits: 1 })}% locked` : ''
    // A vault only counts as a pass when it really stops a sudden move.
    if (!open.length)
      return [
        weak.length
          ? {
              label: `Weak team vault${share}`,
              text: `${vaultSummary(v, desk)}, but ${weak.join(' and ')}`,
              tone: 'warn' as const,
            }
          : { label: `Team vault${share}`, text: vaultSummary(v, desk), tone: 'ok' as const },
      ]
    return open.map((p) => ({
      label: p.status === 'approved' ? 'Team move approved' : 'Team move proposed',
      text: `The team plans to ${proposalText(p, desk).replace(/^./, (c) => c.toLowerCase())}. ${statusText(p, v, nowSec)}`,
      tone: 'warn' as const,
    }))
  })
}
