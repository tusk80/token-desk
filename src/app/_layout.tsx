import '../global.css'

// Defines the background alerts task at startup: Android may wake the app headless to run it.
import '@/features/desk/alerts/alerts-task'

import Ionicons from '@expo/vector-icons/Ionicons'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { useEffect } from 'react'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { AppProviders } from '@/features/core/data-access/app-providers'
import { useTheme } from '@/features/shell/data-access/use-theme'

// Notification taps already acted on. Outside the component: the last response comes back on a remount, which would
// reset a useRef and open the same desk again.
const handledTaps = new Set<string>()

export default function Layout() {
  return (
    <AppProviders>
      <AppTabs />
    </AppProviders>
  )
}

function AppTabs() {
  const { backgroundColor, isDark, mutedColor, tintColor } = useTheme()
  const response = Notifications.useLastNotificationResponse()
  const { cluster, setCluster } = useAppCluster()

  // Tapping an alert opens that token's desk, on the alert's network: on the other one it would say "not a token".
  useEffect(() => {
    const request = response?.notification.request
    const data = request?.content.data
    if (!request || typeof data?.mint !== 'string' || handledTaps.has(request.identifier)) return
    handledTaps.add(request.identifier)
    if ((data.cluster === 'solana:devnet' || data.cluster === 'solana:mainnet') && data.cluster !== cluster.id)
      setCluster(data.cluster)
    router.navigate({ pathname: '/desk/[mint]', params: { mint: data.mint } })
    // Only a new tap opens a desk; a network change on its own must not reopen the last one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [response])

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor },
        tabBarActiveTintColor: tintColor,
        tabBarHideOnKeyboard: true,
        tabBarInactiveTintColor: mutedColor,
        tabBarStyle: {
          backgroundColor,
          borderTopColor: isDark ? '#1F2937' : '#E5E7EB',
        },
      }}
    >
      {/* "/" only redirects to the desk; it isn't a tab of its own. */}
      <Tabs.Screen name="index" options={{ href: null }} />
      <Tabs.Screen
        name="desk"
        options={{
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons color={color as string} name={focused ? 'pulse' : 'pulse-outline'} size={size} />
          ),
          title: 'Desk',
        }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons color={color as string} name={focused ? 'wallet' : 'wallet-outline'} size={size} />
          ),
          title: 'Wallet',
        }}
      />
      {/* The template's sign-a-message demos; the desk's Team segment does the real signing. */}
      <Tabs.Screen name="tools" options={{ href: null }} />
      <Tabs.Screen
        name="settings"
        options={{
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons color={color as string} name={focused ? 'settings' : 'settings-outline'} size={size} />
          ),
          title: 'Settings',
        }}
      />
    </Tabs>
  )
}
