import Ionicons from '@expo/vector-icons/Ionicons'
import { Skeleton } from 'heroui-native/skeleton'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { Image, Linking, Pressable, Text, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'
import type { Finding, Tone } from './findings'

// One accent (the app's blue). Status colours only ever mark a finding, never decorate.
export const INK = 'text-neutral-900 dark:text-neutral-50'
export const SUB = 'text-neutral-600 dark:text-neutral-400'
export const SURFACE = 'rounded-2xl bg-neutral-100 dark:bg-neutral-900'

export function useTones() {
  const { isDark, mutedColor } = useTheme()
  // Darker shades in light mode so icons keep 3:1 on white.
  return {
    info: mutedColor,
    ok: isDark ? '#34D399' : '#059669',
    unknown: mutedColor,
    warn: isDark ? '#FBBF24' : '#D97706',
  } satisfies Record<Tone, string>
}

const ICON: Record<Tone, ComponentProps<typeof Ionicons>['name']> = {
  info: 'information-circle-outline',
  ok: 'checkmark-circle',
  unknown: 'help-circle-outline',
  warn: 'alert-circle',
}

export function Label({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="header" className={`text-xs font-semibold uppercase tracking-wider ${SUB}`}>
      {children}
    </Text>
  )
}

// A titled group on a soft fill: separation without borders.
export function Panel({ children, title }: { children: ReactNode; title: string }) {
  return (
    <View className="gap-2">
      <Label>{title}</Label>
      <View className={`gap-3 p-4 ${SURFACE}`}>{children}</View>
    </View>
  )
}

// A thin ring keeps dark logos visible on the dark theme and light ones on the light theme.
// No image, or one that fails to load: the symbol's first letter, not a blank circle.
export function TokenLogo({ size, symbol, uri }: { size: number; symbol?: string; uri: string | null | undefined }) {
  const style = { borderRadius: size / 2, height: size, width: size }
  // The uri that failed, not a flag: a card swaps the starred image for the desk's, which may load.
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <View
      className="items-center justify-center overflow-hidden border border-neutral-200 bg-neutral-200 dark:border-neutral-700 dark:bg-neutral-800"
      style={style}
    >
      {uri && uri !== failed ? (
        <Image
          accessibilityIgnoresInvertColors
          onError={() => setFailed(uri)}
          source={{ uri }}
          style={{ height: '100%', width: '100%' }}
        />
      ) : symbol ? (
        <Text className={`font-semibold ${SUB}`} importantForAccessibility="no" style={{ fontSize: size * 0.4 }}>
          {[...symbol][0].toUpperCase()}
        </Text>
      ) : null}
    </View>
  )
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="w-1/3 gap-0.5 py-1">
      <Text className={`text-lg font-semibold ${INK}`}>{value}</Text>
      <Text className={`text-xs ${SUB}`}>{label}</Text>
    </View>
  )
}

// One finding as a row; tapping it opens the view with the detail.
export function FindingRow({ finding, onGo }: { finding: Finding; onGo?: () => void }) {
  const tones = useTones()
  const { mutedColor } = useTheme()
  const body = (
    <>
      <Ionicons color={tones[finding.tone]} name={ICON[finding.tone]} size={20} />
      <Text className={`flex-1 text-sm leading-5 ${INK}`}>{finding.text}</Text>
      {onGo ? <Ionicons color={mutedColor} name="chevron-forward" size={16} /> : null}
    </>
  )
  return onGo ? (
    <Pressable
      accessibilityHint="Opens the detail"
      accessibilityRole="button"
      className="min-h-11 flex-row items-center gap-3 py-1 active:opacity-60"
      onPress={onGo}
    >
      {body}
    </Pressable>
  ) : (
    <View className="min-h-11 flex-row items-center gap-3 py-1">{body}</View>
  )
}

// Compact signal on a home card: a tinted pill only when it needs attention.
export function Signal({ finding }: { finding: Finding }) {
  const tones = useTones()
  const warn = finding.tone === 'warn'
  return (
    <View
      className={
        warn
          ? 'flex-row items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 dark:bg-amber-950'
          : 'flex-row items-center gap-1.5 rounded-full bg-white px-2.5 py-1 dark:bg-neutral-800'
      }
    >
      <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: tones[finding.tone] }} />
      <Text
        className={
          warn
            ? 'text-xs font-medium text-amber-900 dark:text-amber-100'
            : 'text-xs text-neutral-700 dark:text-neutral-300'
        }
      >
        {finding.label}
      </Text>
    </View>
  )
}

export function Line({ good, text }: { good: boolean; text: string }) {
  const tones = useTones()
  return (
    <View className="flex-row items-start gap-2">
      <Ionicons color={good ? tones.ok : tones.warn} name={good ? 'checkmark-circle' : 'alert-circle'} size={18} />
      <Text className={`flex-1 text-sm leading-5 ${INK}`}>{text}</Text>
    </View>
  )
}

export function CoinGeckoLink() {
  return (
    <Pressable
      accessibilityRole="link"
      className="min-h-11 items-center justify-center"
      // CoinGecko's attribution guide: this wording and link for on-chain (GeckoTerminal) data.
      onPress={() => Linking.openURL('https://www.coingecko.com/en/api/?utm_source=token-desk&utm_medium=referral')}
    >
      <Text className={`text-sm underline ${SUB}`}>Powered by CoinGecko API</Text>
    </Pressable>
  )
}

export const Muted = ({ children }: { children: ReactNode }) => (
  <Text className={`text-xs leading-4 ${SUB}`}>{children}</Text>
)
export const Loading = () => <Skeleton className="h-16 w-full rounded-xl" />
export const Problem = ({ text }: { text: string }) => (
  <Text className="text-sm text-red-600 dark:text-red-400">{text}</Text>
)
