import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { Button } from 'heroui-native/button'
import { Switch } from 'heroui-native/switch'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useWatchlist } from '@/features/desk/data-access/watchlist'
import { INK, SUB, SURFACE } from '@/features/desk/ui/desk-ui'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { formatError } from '@/features/wallet/util/format-error'
import { alertsEnabled, disableAlerts, enableAlerts, runChecks } from './alerts-task'

// A compact row: on/off at a glance, the details one tap away.
export function DeskAlertsCard() {
  const { mutedColor, tintColor } = useTheme()
  const { list } = useWatchlist()
  const enabled = useQuery({ queryKey: ['alerts-enabled'], queryFn: alertsEnabled })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  async function act(fn: () => Promise<string>) {
    setBusy(true)
    setNote(null)
    try {
      setNote(await fn())
    } catch (e) {
      setNote(formatError(e))
    } finally {
      setBusy(false)
      void enabled.refetch()
    }
  }

  const toggle = () =>
    act(async () => {
      if (enabled.data) {
        await disableAlerts()
        return 'Alerts are off.'
      }
      return (await enableAlerts())
        ? 'Alerts are on.'
        : 'Notifications are blocked for Token Desk. Allow them in Android settings.'
    })

  return (
    <View className={SURFACE}>
      <View className="flex-row items-center gap-3 py-1 pl-4 pr-3">
        <Pressable
          accessibilityHint={open ? 'Hides how alerts work' : 'Shows how alerts work'}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          className="min-h-14 flex-1 flex-row items-center gap-3"
          onPress={() => setOpen(!open)}
        >
          <Ionicons color={tintColor} name={enabled.data ? 'notifications' : 'notifications-outline'} size={20} />
          <View className="flex-1">
            <Text className={`font-semibold ${INK}`}>Alerts {enabled.data ? 'on' : 'off'}</Text>
            <Text className={`text-xs ${SUB}`} numberOfLines={1}>
              {list.length
                ? `Watching ${list.map((w) => w.symbol || w.name).join(', ')}`
                : 'Star a token on its desk to watch it.'}
            </Text>
          </View>
          <Ionicons color={mutedColor} name={open ? 'chevron-up' : 'chevron-down'} size={16} />
        </Pressable>
        <Switch
          accessibilityLabel="Alerts"
          hitSlop={12}
          isDisabled={busy || enabled.isPending}
          isSelected={!!enabled.data}
          onSelectedChange={toggle}
        />
      </View>
      {open ? (
        <View className="gap-3 px-4 pb-4">
          <Text className={`text-sm leading-5 ${SUB}`}>
            Your starred tokens are checked about every 30 minutes. Your phone buzzes when money leaves the pools, a new
            pool opens, a pool drifts off price, the price moves 15% or more, or a switch changes hands. Plus a brief
            every morning after 8:00.
          </Text>
          {list.length ? (
            <Text className={`text-xs ${SUB}`}>Watching {list.map((w) => w.symbol || w.name).join(', ')}.</Text>
          ) : null}
          <Button
            isDisabled={busy || list.length === 0}
            onPress={() =>
              act(async () => {
                const { alerts, checked } = await runChecks()
                return checked === 0
                  ? 'Couldn’t reach the data right now; try again in a minute.'
                  : alerts
                    ? `Checked ${checked} tokens: ${alerts} alerts sent.`
                    : `Checked ${checked} tokens: nothing new since the last check.`
              })
            }
            variant="secondary"
          >
            <Button.Label>{busy ? 'Checking…' : 'Check now'}</Button.Label>
          </Button>
        </View>
      ) : null}
      {note ? (
        <Text accessibilityLiveRegion="polite" className={`px-4 pb-3 text-sm ${INK}`}>
          {note}
        </Text>
      ) : null}
    </View>
  )
}
