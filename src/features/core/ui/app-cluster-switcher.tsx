import Ionicons from '@expo/vector-icons/Ionicons'
import type { SolanaClusterId } from '@wallet-ui/react-native-kit'
import { Chip } from 'heroui-native/chip'
import { Description } from 'heroui-native/description'
import { Label } from 'heroui-native/label'
import { cn } from 'heroui-native/utils'
import { Pressable, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'

const NOTES: Partial<Record<SolanaClusterId, string>> = {
  'solana:devnet': 'Test network: free test tokens, nothing here is worth money.',
  'solana:mainnet': 'The real network: real tokens and real money.',
}

export function AppClusterSwitcher() {
  const { cluster: activeCluster, clusters, setCluster } = useAppCluster()

  return (
    <View className="gap-3">
      {clusters.map((cluster) => {
        const isActive = activeCluster.id === cluster.id

        return (
          <Pressable
            accessibilityRole="button"
            className={cn(
              'w-full flex-row items-center justify-between gap-3 rounded-2xl border px-4 py-3',
              isActive
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-950'
                : 'border-neutral-200 bg-white dark:border-neutral-800 dark:bg-black',
            )}
            key={cluster.id}
            onPress={() => {
              if (cluster.isEnabled) setCluster(cluster.id)
            }}
          >
            {/* heroui's Label and Chip take touches themselves, so taps on the text never reached the row. */}
            <View className="flex-1 gap-1" style={{ pointerEvents: 'none' }}>
              <View className="flex-row items-center gap-2">
                <Label
                  className={cn(
                    'text-base font-semibold',
                    isActive ? 'text-blue-700 dark:text-blue-300' : 'text-neutral-900 dark:text-white',
                  )}
                >
                  {cluster.label}
                </Label>
                {isActive ? <Ionicons color="#22C55E" name="checkmark-circle" size={16} /> : null}
              </View>
              <Description>{NOTES[cluster.id] ?? cluster.url}</Description>
            </View>
            <View style={{ pointerEvents: 'none' }}>
              <ClusterStatusChip isActive={isActive} isEnabled={cluster.isEnabled} />
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}

function ClusterStatusChip({ isActive, isEnabled }: { isActive: boolean; isEnabled: boolean }) {
  if (isActive) {
    return (
      <Chip color="success" size="sm" variant="soft">
        Active
      </Chip>
    )
  }

  if (isEnabled) {
    return (
      // A URL is set; nothing checked that it answers, so not "Ready".
      <Chip color="default" size="sm" variant="soft">
        Configured
      </Chip>
    )
  }

  return (
    <Chip color="warning" size="sm" variant="soft">
      Disabled
    </Chip>
  )
}
