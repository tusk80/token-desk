// "12.5" with 6 decimals -> 12_500_000n. Exact (no floats: these are token base units); null if not a plain amount.
export function parseAmount(text: string, decimals: number): bigint | null {
  const parts = text.trim().split('.')
  if (parts.length > 2) return null
  const [whole, frac = ''] = parts
  if (!/^\d*$/.test(whole) || !/^\d*$/.test(frac) || whole + frac === '' || frac.length > decimals) return null
  return BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0')
}
