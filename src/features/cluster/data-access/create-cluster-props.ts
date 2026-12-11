import { createMMKV } from 'react-native-mmkv'
import { createClusterStore, type ClusterStore } from '@/features/cluster/data-access/cluster-store'
import { createMmkvCache } from '@/features/cluster/data-access/mmkv-cache'

// v3: forget RPC URLs saved before each network got its own server.
export const APP_CLUSTER_STORAGE_KEY = 'wallet-ui:cluster:v3'
export const APP_STORAGE_ID = 'token-desk'

const storage = createMMKV({ id: APP_STORAGE_ID })

export interface ClusterProviderConfig {
  store: ClusterStore
}

// One store for the app, the API calls and the background alerts, so a switch in Settings reaches all of them.
export const clusterStore = createClusterStore({
  cache: createMmkvCache({ storage, storageKey: APP_CLUSTER_STORAGE_KEY }),
})

export function createClusterProps(): ClusterProviderConfig {
  return { store: clusterStore }
}
