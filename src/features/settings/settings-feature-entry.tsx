import Constants from 'expo-constants'
import Ionicons from '@expo/vector-icons/Ionicons'
import { Link } from 'expo-router'
import { Card } from 'heroui-native/card'
import { Linking, Pressable, Text, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { ShellUiThemeSwitcher } from '@/features/shell/ui/shell-ui-theme-switcher'
import { Label } from '@/features/desk/ui/desk-ui'
import { APP_IDENTITY_URI } from '@/features/wallet/util/create-sign-in-payload'
import packageJson from '../../../package.json'

export function SettingsFeatureEntry() {
  const { tintColor } = useTheme()
  const appName = Constants.expoConfig?.name ?? 'Token Desk'
  const appVersion = packageJson.version

  return (
    <ShellUiPage contentClassName="flex-1 justify-between gap-0">
      <View className="gap-6">
        <Link asChild href="/settings/cluster">
          <Pressable accessibilityRole="button">
            <Card className="gap-2 p-5">
              <View className="flex-row items-center gap-2">
                <Ionicons color={tintColor} name="server-outline" size={22} />
                <Card.Title className="flex-1 text-xl font-bold">Network</Card.Title>
                <Ionicons color={tintColor} name="chevron-forward" size={18} />
              </View>
              <Card.Description className="leading-relaxed">
                The Solana network the app reads from and your wallet signs on.
              </Card.Description>
            </Card>
          </Pressable>
        </Link>
        <View className="gap-2">
          <Label>Theme</Label>
          <ShellUiThemeSwitcher />
        </View>
      </View>
      <View className="items-center gap-1 py-3">
        <View className="flex-row gap-6">
          {(['Terms', 'Privacy'] as const).map((page) => (
            <Pressable
              accessibilityRole="link"
              className="min-h-11 justify-center"
              key={page}
              onPress={() => Linking.openURL(`${APP_IDENTITY_URI}/${page.toLowerCase()}`)}
            >
              <Text className="text-blue-600 underline dark:text-blue-400">{page}</Text>
            </Pressable>
          ))}
        </View>
        <Text className="text-center text-muted">{`${appName} v${appVersion}`}</Text>
      </View>
    </ShellUiPage>
  )
}
