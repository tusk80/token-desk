import * as BackgroundTask from 'expo-background-task'
import * as Notifications from 'expo-notifications'
import { AndroidImportance } from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { createMMKV } from 'react-native-mmkv'

import { APP_STORAGE_ID } from '@/features/cluster/data-access/create-cluster-props'
import { get, type Desk } from '@/features/desk/data-access/desk-api'
import { readWatchlist } from '@/features/desk/data-access/watchlist'
import { brief, compare, OFF_PRICE_PCT, type Snapshot } from './compare'

// Checks the starred tokens in the background (Android WorkManager via expo-background-task).
// This module must be imported at startup, so the task is defined when Android wakes the app headless.

export const ALERTS_TASK = 'token-desk-alerts'
const CHANNEL = 'token-alerts'
const BRIEF_HOUR = 8 // the morning brief goes out on the first check after 8:00 local time
const storage = createMMKV({ id: APP_STORAGE_ID })
const snapKey = (mint: string) => `alerts:snap:${mint}`
const BRIEF_KEY = 'alerts:brief-day'

function snapshotOf(desk: Desk): Snapshot {
  return {
    at: desk.at,
    priceUsd: desk.token.priceUsd,
    liquidityUsd: desk.token.liquidityUsd,
    pools: (desk.pools ?? []).map((p) => ({ address: p.address, name: p.name })),
    offPools: (desk.gaps?.gaps ?? [])
      .filter((g) => Math.abs(g.gapPct) >= OFF_PRICE_PCT)
      .map((g) => ({ address: g.address, name: g.name, gapPct: g.gapPct })),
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

const notify = (title: string, body: string, mint: string) =>
  Notifications.scheduleNotificationAsync({ content: { body, data: { mint }, title }, trigger: { channelId: CHANNEL } })

// Also run from the "Check now" button, so the demo doesn't wait on Android's schedule.
export async function runChecks(now = new Date()): Promise<{ checked: number; alerts: number }> {
  await ensureChannel()
  // Local date, since the brief is tied to local 8:00 (a UTC date would flip at 3:00 in Istanbul).
  const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
  const sendBrief = now.getHours() >= BRIEF_HOUR && storage.getString(BRIEF_KEY) !== today
  let checked = 0
  let alerts = 0
  for (const w of readWatchlist()) {
    // One token failing (rate limit, network) mustn't stop the others; it's simply checked next time.
    const desk = await get<Desk>(`/api/desk?mint=${w.mint}`).catch(() => null)
    if (!desk) continue
    checked++
    const next = snapshotOf(desk)
    const saved = storage.getString(snapKey(w.mint))
    const prev: Snapshot | undefined = saved ? JSON.parse(saved) : undefined
    const label = desk.token.symbol || w.symbol || w.name
    for (const line of prev ? compare(prev, next) : []) {
      await notify(label, line, w.mint)
      alerts++
    }
    if (sendBrief) await notify(`${label} today`, brief(prev, next), w.mint)
    storage.set(snapKey(w.mint), JSON.stringify(next))
  }
  if (sendBrief && checked > 0) storage.set(BRIEF_KEY, today)
  return { checked, alerts }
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
