import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

import { APP_STORAGE_ID } from '@/features/cluster/data-access/create-cluster-props'

export interface Watched {
  mint: string
  name: string
  symbol: string
  image: string | null
}

const storage = createMMKV({ id: APP_STORAGE_ID })
const KEY = 'desk:watchlist'

export function readWatchlist(): Watched[] {
  try {
    return JSON.parse(storage.getString(KEY) ?? '[]')
  } catch {
    return []
  }
}

// One shared list, so starring a token on its desk shows up on the home screen at once.
const $watchlist = atom<Watched[]>(readWatchlist())

// The tokens a team watches stay on this phone only.
export function useWatchlist() {
  const list = useStore($watchlist)
  const save = (next: Watched[]) => {
    storage.set(KEY, JSON.stringify(next))
    $watchlist.set(next)
  }
  return {
    list,
    isWatched: (mint: string) => list.some((w) => w.mint === mint),
    add: (w: Watched) => save([w, ...list.filter((x) => x.mint !== w.mint)]),
    remove: (mint: string) => save(list.filter((x) => x.mint !== mint)),
  }
}
