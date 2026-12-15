// Drops trailing zeros: $10K and $1.2M, not $10.0K and $1.20M.
const fixed = (n: number, digits: number) => String(Number(n.toFixed(digits)))

export const usd = (n: number | null | undefined) =>
  n == null
    ? '–'
    : n >= 1e9
      ? `$${fixed(n / 1e9, 2)}B`
      : n >= 1e6
        ? `$${fixed(n / 1e6, 2)}M`
        : n >= 1e3
          ? `$${fixed(n / 1e3, 1)}K`
          : n === 0
            ? '$0'
            : `$${n.toFixed(n < 10 ? 2 : 0)}`

const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉'

// Meme prices: four significant digits. Below $0.0001 the zeros are counted for the reader,
// $0.0₅1893 for $0.000001893, the way DEX screens show them.
export function price(n: number | null | undefined) {
  if (n == null) return '–'
  if (n >= 1) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  if (n === 0 || n >= 1e-4) return `$${Number(n.toPrecision(4))}`
  // From the rounded exponential form, so a carry (9.9996e-5 to 1.000e-4) moves the exponent too.
  const [mantissa, exp] = n.toExponential(3).split('e')
  if (+exp >= -4) return `$${Number(n.toPrecision(4))}`
  const zeros = -exp - 1
  const digits = mantissa.replace('.', '').replace(/0+$/, '')
  return `$0.0${[...String(zeros)].map((d) => SUBSCRIPT[+d]).join('')}${digits}`
}

export const count = (n: number) => n.toLocaleString('en-US')
export const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`

export const pct = (n: number | null | undefined, digits = 1) => (n == null ? '–' : `${n.toFixed(digits)}%`)

export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

const DEXES: Record<string, string> = {
  fluxbeam: 'FluxBeam',
  meteora: 'Meteora',
  'meteora-dlmm': 'Meteora DLMM',
  orca: 'Orca',
  pumpswap: 'PumpSwap',
  raydium: 'Raydium',
  'raydium-clmm': 'Raydium CLMM',
}
// CoinGecko's dex ids ("raydium-clmm") as people write them. The server sends "" when CoinGecko names none.
export const dexName = (id: string) => DEXES[id] ?? (id ? id.charAt(0).toUpperCase() + id.slice(1) : 'an unnamed DEX')

export function span(from: string, to: string) {
  const min = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  return min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`
}

// `now` is passed in where the text must keep counting: a memoising compiler can't see Date.now() change.
export function ago(iso: string, now = Date.now()) {
  const min = Math.round((now - Date.parse(iso)) / 60_000)
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`
}
