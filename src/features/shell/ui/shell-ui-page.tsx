import { KeyboardAvoidingView, ScrollView, View } from 'react-native'
import type { ComponentRef, PropsWithChildren, Ref } from 'react'
import { cn } from 'heroui-native/utils'

type ShellUiPageProps = PropsWithChildren<{
  centered?: boolean
  contentClassName?: string
  contentContainerClassName?: string
  ref?: Ref<ComponentRef<typeof ScrollView>>
}>

export function ShellUiPage({
  centered,
  contentClassName,
  contentContainerClassName,
  children,
  ref,
}: ShellUiPageProps) {
  return (
    // Padding as tall as the keyboard, so a field near the bottom can still be scrolled above it.
    <KeyboardAvoidingView behavior="padding" className="flex-1 bg-white dark:bg-black">
      <ScrollView
        className="flex-1 bg-white dark:bg-black"
        contentContainerStyle={{ flexGrow: 1 }}
        contentContainerClassName={cn(
          'gap-6 px-4 py-2',
          {
            'flex-grow justify-center ': centered,
          },
          contentContainerClassName,
        )}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        ref={ref}
      >
        <View className={cn('gap-6', contentClassName)}>{children}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
