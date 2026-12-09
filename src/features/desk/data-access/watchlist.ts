import { useState } from 'react'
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

function read(): Watched[] {
  try {
    return JSON.parse(storage.getString(KEY) ?? '[]')
  } catch {
    return []
  }
}

// The tokens a team watches stay on this phone only.
export function useWatchlist() {
  const [list, setList] = useState<Watched[]>(read)
  const save = (next: Watched[]) => {
    storage.set(KEY, JSON.stringify(next))
    setList(next)
  }
  return {
    list,
    isWatched: (mint: string) => list.some((w) => w.mint === mint),
    add: (w: Watched) => save([w, ...list.filter((x) => x.mint !== w.mint)]),
    remove: (mint: string) => save(list.filter((x) => x.mint !== mint)),
  }
}
