import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { useWatchlist } from '@/features/desk/data-access/watchlist'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { formatError } from '@/features/wallet/util/format-error'
import { alertsEnabled, disableAlerts, enableAlerts, runChecks } from './alerts-task'

export function DeskAlertsCard() {
  const { tintColor } = useTheme()
  const { list } = useWatchlist()
  const enabled = useQuery({ queryKey: ['alerts-enabled'], queryFn: alertsEnabled })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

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

  return (
    <Card className="w-full p-4">
      <Card.Body className="gap-3">
        <View className="flex-row items-center gap-2">
          <Ionicons color={tintColor} name="notifications-outline" size={20} />
          <Card.Title className="flex-1 text-lg font-bold">Alerts</Card.Title>
          <Text className={enabled.data ? 'text-sm font-semibold text-emerald-600' : 'text-sm text-neutral-500'}>
            {enabled.data ? 'On' : 'Off'}
          </Text>
        </View>
        <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">
          Your starred tokens are checked about every 30 minutes. Your phone buzzes when money leaves the pools, a new
          pool opens, a pool drifts off price, the price moves 15% or more, or a switch changes hands. Plus a brief
          every morning after 8:00.
        </Text>
        {list.length === 0 ? (
          <Text className="text-sm text-amber-600">Star a token on its desk to watch it.</Text>
        ) : (
          <Text className="text-xs text-neutral-500">Watching {list.map((w) => w.symbol || w.name).join(', ')}.</Text>
        )}
        <View className="flex-row gap-2">
          <View className="flex-1">
            <Button
              isDisabled={busy || enabled.isPending}
              onPress={() =>
                act(async () => {
                  if (enabled.data) {
                    await disableAlerts()
                    return 'Alerts are off.'
                  }
                  return (await enableAlerts())
                    ? 'Alerts are on.'
                    : 'Notifications are blocked for Token Desk. Allow them in Android settings.'
                })
              }
              variant={enabled.data ? 'outline' : 'primary'}
            >
              <Button.Label>{enabled.data ? 'Turn off' : 'Turn on alerts'}</Button.Label>
            </Button>
          </View>
          <View className="flex-1">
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
              variant="outline"
            >
              <Button.Label>{busy ? 'Checking…' : 'Check now'}</Button.Label>
            </Button>
          </View>
        </View>
        {note ? <Text className="text-sm text-neutral-700 dark:text-neutral-300">{note}</Text> : null}
      </Card.Body>
    </Card>
  )
}
