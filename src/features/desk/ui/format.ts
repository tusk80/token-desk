export const usd = (n: number | null | undefined) =>
  n == null
    ? '–'
    : n >= 1e9
      ? `$${(n / 1e9).toFixed(2)}B`
      : n >= 1e6
        ? `$${(n / 1e6).toFixed(2)}M`
        : n >= 1e3
          ? `$${(n / 1e3).toFixed(1)}K`
          : `$${n.toFixed(n < 10 ? 2 : 0)}`

// Meme prices: four significant digits instead of a wall of zeros.
export const price = (n: number | null | undefined) =>
  n == null ? '–' : n >= 1 ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : `$${n.toPrecision(4)}`

export const pct = (n: number | null | undefined, digits = 1) => (n == null ? '–' : `${n.toFixed(digits)}%`)

export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

export function span(from: string, to: string) {
  const min = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  return min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`
}

export function ago(iso: string) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`
}
