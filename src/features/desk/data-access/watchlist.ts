import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

import { APP_STORAGE_ID, clusterStore } from '@/features/cluster/data-access/create-cluster-props'
import { apiCluster, type ApiCluster } from '@/features/desk/data-access/desk-api'

export interface Watched {
  mint: string
  name: string
  symbol: string
  image: string | null
  cluster?: ApiCluster // the network it was starred on; stars from before networks were kept apart have none
}

// A token lives on one network. Stars without one read as mainnet, where nearly all of them were made.
export const networkOf = (w: Watched): ApiCluster => w.cluster ?? 'solana:mainnet'

const storage = createMMKV({ id: APP_STORAGE_ID })
const KEY = 'desk:watchlist'

// Every star, on both networks.
export function readWatchlist(): Watched[] {
  try {
    return JSON.parse(storage.getString(KEY) ?? '[]')
  } catch {
    return []
  }
}

// One shared list, so starring a token on its desk shows up on the home screen at once.
const $watchlist = atom<Watched[]>(readWatchlist())

// The tokens a team watches stay on this phone only. `list` is the network picked in Settings; `all` is both.
export function useWatchlist() {
  const all = useStore($watchlist)
  const net = apiCluster(useStore(clusterStore.$clusterId))
  const list = all.filter((w) => networkOf(w) === net)
  const save = (next: Watched[]) => {
    storage.set(KEY, JSON.stringify(next))
    $watchlist.set(next)
  }
  // The other network's stars always stay, even for the same address.
  const without = (mint: string) => all.filter((x) => x.mint !== mint || networkOf(x) !== net)
  return {
    all,
    list,
    isWatched: (mint: string) => list.some((w) => w.mint === mint),
    add: (w: Watched) => save([{ ...w, cluster: net }, ...without(w.mint)]),
    remove: (mint: string) => save(without(mint)),
  }
}
