import { useLocalSearchParams } from 'expo-router'

import { DeskFeatureToken } from '@/features/desk/desk-feature-token'

export default function DeskToken() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  return <DeskFeatureToken mint={mint} />
}
