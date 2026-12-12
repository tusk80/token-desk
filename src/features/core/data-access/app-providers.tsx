import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import type { AppIdentity } from '@wallet-ui/react-native-kit'
import { MobileWalletProvider } from '@wallet-ui/react-native-kit'
import { HeroUINativeProvider } from 'heroui-native/provider'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useEffect, useRef, type PropsWithChildren, type ReactNode } from 'react'

import { ClusterProvider, useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { createClusterProps } from '@/features/cluster/data-access/create-cluster-props'
import { ShellUiThemeStatusBar } from '@/features/shell/ui/shell-ui-theme-status-bar'
import { APP_IDENTITY_URI } from '@/features/wallet/util/create-sign-in-payload'

const identity: AppIdentity = { icon: 'icon.png', name: 'Token Desk', uri: APP_IDENTITY_URI }
const queryClient = new QueryClient()
const clusterConfig = createClusterProps()

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
        <QueryClientProvider client={queryClient}>
          <ClusterProvider store={clusterConfig.store}>
            <AppWalletProviders>{children}</AppWalletProviders>
          </ClusterProvider>
        </QueryClientProvider>
      </HeroUINativeProvider>
    </GestureHandlerRootView>
  )
}

function AppWalletProviders({ children }: PropsWithChildren) {
  const { cluster } = useAppCluster()
  // Each network has its own server and tokens: drop what was loaded for the last one and load it again.
  const queryClient = useQueryClient()
  const shown = useRef(cluster.id)
  useEffect(() => {
    if (shown.current === cluster.id) return
    shown.current = cluster.id
    void queryClient.resetQueries()
  }, [cluster.id, queryClient])

  return (
    <MobileWalletProvider cluster={cluster} identity={identity}>
      <View className="flex-1 bg-white dark:bg-black">
        {children}
        <ShellUiThemeStatusBar />
      </View>
    </MobileWalletProvider>
  )
}
