import { createMMKV } from 'react-native-mmkv'
import { createClusterStore, type ClusterStore } from '@/features/cluster/data-access/cluster-store'
import { createMmkvCache } from '@/features/cluster/data-access/mmkv-cache'

// v2: forget a saved mainnet URL from before the RPC moved behind our server.
export const APP_CLUSTER_STORAGE_KEY = 'wallet-ui:cluster:v2'
export const APP_STORAGE_ID = 'token-desk'

const storage = createMMKV({ id: APP_STORAGE_ID })

export interface ClusterProviderConfig {
  store: ClusterStore
}

export function createClusterProps(): ClusterProviderConfig {
  const store = createClusterStore({
    cache: createMmkvCache({ storage, storageKey: APP_CLUSTER_STORAGE_KEY }),
  })
  return { store }
}
