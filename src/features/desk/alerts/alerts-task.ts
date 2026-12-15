import * as BackgroundTask from 'expo-background-task'
import * as Notifications from 'expo-notifications'
import { AndroidImportance } from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { createMMKV } from 'react-native-mmkv'

import { APP_STORAGE_ID } from '@/features/cluster/data-access/create-cluster-props'
import { get, type ApiCluster, type Desk, type VaultLookup } from '@/features/desk/data-access/desk-api'
import { networkOf, readWatchlist, type Watched } from '@/features/desk/data-access/watchlist'
import { poolMoney } from '@/features/desk/ui/findings'
import { proposalText } from '@/features/desk/ui/vault-format'
import { brief, compare, OFF_PRICE_PCT, type Snapshot } from './compare'

// Checks the starred tokens in the background (Android WorkManager via expo-background-task).
// This module must be imported at startup, so the task is defined when Android wakes the app headless.

export const ALERTS_TASK = 'token-desk-alerts'
const CHANNEL = 'token-alerts'
const BRIEF_HOUR = 8 // the morning brief goes out on the first check after 8:00 local time
const storage = createMMKV({ id: APP_STORAGE_ID })
// Mainnet keeps the key it always had, so its history survives; devnet gets its own.
const snapKey = (w: Watched) =>
  networkOf(w) === 'solana:devnet' ? `alerts:snap:devnet:${w.mint}` : `alerts:snap:${w.mint}`
// The day each network's brief last went out, so one network failing or briefing never skips the other.
const briefKey = (net: ApiCluster) => (net === 'solana:devnet' ? 'alerts:brief-day:devnet' : 'alerts:brief-day')

function snapshotOf(desk: Desk, vault: VaultLookup | null): Snapshot {
  const money = poolMoney(desk.pools)
  const g = desk.gaps
  return {
    at: desk.at,
    priceUsd: desk.token.priceUsd,
    liquidityUsd: money?.usd ?? null,
    pools: (desk.pools ?? []).map((p) => ({ address: p.address, name: p.name })),
    poolsCapped: money?.capped ?? false,
    offPools: (g?.gaps ?? [])
      .filter((x) => Math.abs(x.gapPct) >= OFF_PRICE_PCT)
      .map((x) => ({ address: x.address, name: x.name, gapPct: x.gapPct })),
    // Fewer than two active pools means nothing was compared: say so, never "all in line".
    offCount: g?.reference && g.compared >= 2 ? g.gaps.length : null,
    vault: vault
      ? vault.vaults.flatMap((v) =>
          v.proposals.map((p) => ({
            index: `${v.multisig}:${p.index}`,
            readyAt: p.readyAt,
            status: p.status,
            text: proposalText(p, desk),
          })),
        )
      : undefined,
    // No chain read this time: leave the switches unknown rather than "nobody".
    ...(desk.chain ? { mintAuthority: desk.chain.mintAuthority, freezeAuthority: desk.chain.freezeAuthority } : {}),
  }
}

// Idempotent; Android drops notifications sent to a channel that does not exist yet.
const ensureChannel = () =>
  Notifications.setNotificationChannelAsync(CHANNEL, {
    importance: AndroidImportance.HIGH,
    name: 'Token alerts',
  })

// The star's network rides along, so a tap can open the desk on the network the alert is about.
const notify = (title: string, body: string, w: Watched) =>
  Notifications.scheduleNotificationAsync({
    content: { body, data: { cluster: networkOf(w), mint: w.mint }, title },
    trigger: { channelId: CHANNEL },
  })

type Checked = { checked: number; alerts: number; first: number }
let running: Promise<Checked> | null = null

// Also run from the "Check now" button, so the demo doesn't wait on Android's schedule. A second call while one
// runs (the background task and the button) shares it, so no alert or brief goes out twice.
export function runChecks(now = new Date()): Promise<Checked> {
  running ??= check(now).finally(() => {
    running = null
  })
  return running
}

async function check(now: Date): Promise<Checked> {
  await ensureChannel()
  // Local date, since the brief is tied to local 8:00 (a UTC date would flip at 3:00 in Istanbul).
  const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
  const briefDue = (net: ApiCluster) => now.getHours() >= BRIEF_HOUR && storage.getString(briefKey(net)) !== today
  const briefed = new Set<ApiCluster>()
  let checked = 0
  let alerts = 0
  let first = 0 // tokens with no earlier check to compare against
  for (const w of readWatchlist()) {
    // One token failing (rate limit, network) mustn't stop the others; it's simply checked next time.
    // Each star is read from its own network's server, whatever Settings is on now.
    const net = networkOf(w)
    const desk = await get<Desk>(`/api/desk?mint=${w.mint}`, undefined, net).catch(() => null)
    if (!desk) continue
    checked++
    const vault = await get<VaultLookup>(`/api/vault?mint=${w.mint}`, undefined, net).catch(() => null)
    const next = snapshotOf(desk, vault)
    const saved = storage.getString(snapKey(w))
    let prev: Snapshot | undefined
    try {
      prev = saved ? JSON.parse(saved) : undefined
    } catch {
      // A broken saved check is replaced below; until then there's nothing to compare against.
    }
    if (!prev) first++
    const label = desk.token.symbol || w.symbol || w.name
    for (const line of prev ? compare(prev, next) : []) {
      await notify(label, line, w)
      alerts++
    }
    // Marked as sent only after the loop, so every token on the network gets today's brief.
    if (briefDue(net)) {
      await notify(`${label} today`, brief(prev, next), w)
      briefed.add(net)
    }
    storage.set(snapKey(w), JSON.stringify(next))
  }
  for (const net of briefed) storage.set(briefKey(net), today)
  return { checked, alerts, first }
}

TaskManager.defineTask(ALERTS_TASK, async () => {
  try {
    await runChecks()
    return BackgroundTask.BackgroundTaskResult.Success
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed
  }
})

// Show alerts as banners even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
})

export async function enableAlerts(): Promise<boolean> {
  const { granted } = await Notifications.requestPermissionsAsync()
  if (!granted) return false
  await ensureChannel()
  // Android treats this as a minimum; checks land roughly every 30 to 60 minutes.
  await BackgroundTask.registerTaskAsync(ALERTS_TASK, { minimumInterval: 30 })
  return true
}

export const disableAlerts = () => BackgroundTask.unregisterTaskAsync(ALERTS_TASK)
export const alertsEnabled = () => TaskManager.isTaskRegisteredAsync(ALERTS_TASK)
