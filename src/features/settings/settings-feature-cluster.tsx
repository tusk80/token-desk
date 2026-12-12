import Ionicons from '@expo/vector-icons/Ionicons'
import { Card } from 'heroui-native/card'
import { View } from 'react-native'

import { AppClusterSwitcher } from '@/features/core/ui/app-cluster-switcher'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

export function SettingsFeatureCluster() {
  const { tintColor } = useTheme()

  return (
    <ShellUiPage>
      <Card className="gap-4 p-5">
        <Card.Body className="gap-1">
          <View className="flex-row items-center gap-2">
            <Ionicons color={tintColor} name="server-outline" size={22} />
            <Card.Title className="text-xl font-bold">Network</Card.Title>
          </View>
          <Card.Description className="leading-relaxed">
            The Solana network the app reads from and your wallet signs on.
          </Card.Description>
        </Card.Body>
        <AppClusterSwitcher />
      </Card>
    </ShellUiPage>
  )
}
