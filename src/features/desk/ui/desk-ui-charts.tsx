import { useState, type ReactNode } from 'react'
import { View } from 'react-native'
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg'
import { useUniwind } from 'uniwind'

import type { ChartPoint, DepthPoint } from '@/features/desk/data-access/desk-api'
import { pct, usd } from '@/features/desk/ui/format'

// Hairline marks on a calm neutral base. Two accents (blue = the main thing, amber = look here),
// plus green / red for buy / sell. Shades picked for 3:1 marks and 4.5:1 text on the panel surface.
// `surface` must equal the Panel fill (SURFACE in desk-ui: neutral-100 / neutral-900): label halos
// are painted in it, so any mismatch shows as a box around chart text.
const LIGHT = {
  fg: '#171717',
  surface: '#F5F5F5',
  muted: '#525252',
  line: '#D4D4D4',
  track: '#E5E5E5',
  grey: ['#525252', '#8A8A8A'],
  band: '#E3E3E3',
  accent: '#208AEF',
  warn: '#B45309',
  buy: '#047857',
  sell: '#E11D48',
}
const DARK = {
  fg: '#FAFAFA',
  surface: '#171717',
  muted: '#A3A3A3',
  line: '#404040',
  track: '#262626',
  grey: ['#A3A3A3', '#737373'],
  band: '#333333',
  accent: '#3B9BF5',
  warn: '#FBBF24',
  buy: '#34D399',
  sell: '#FB7185',
}
export type ChartColors = typeof LIGHT

// A step between two #RRGGBB colours, so a run of pools gets one shade each instead of two alternating greys.
export function mix(a: string, b: string, t: number) {
  const ch = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16)
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

// Truncated, not rounded: a gap under 1% never reads as 1.00%, so the label agrees with the 1% rule.
// The sign comes from the truncated value, so a gap that truncates to zero reads 0.00%, not +0.00%.
export const gapPct = (n: number) => {
  const d = Math.abs(n) < 10 ? 2 : 1
  const t = Math.trunc(n * 10 ** d) / 10 ** d
  return `${t > 0 ? '+' : ''}${t.toFixed(d)}%`
}
export const useChartColors = (): ChartColors => (useUniwind().theme === 'dark' ? DARK : LIGHT)

// One wrapper so every chart is read out as a single sentence instead of loose SVG labels.
export function Chart({ children, label }: { children: ReactNode; label: string }) {
  return (
    <View accessibilityLabel={label} accessibilityRole="image" accessible>
      {children}
    </View>
  )
}

export function Swatch({ color, round }: { color: string; round?: boolean }) {
  return (
    <View className={round ? 'h-2 w-2 rounded-full' : 'h-2.5 w-2.5 rounded-sm'} style={{ backgroundColor: color }} />
  )
}

// --- Rings: the pools donut and the top-10 gauge ---

export type Slice = { color: string; value: number }

// Where each part starts: the sum of the parts before it.
const starts = (parts: Slice[]) => parts.map((_, i) => parts.slice(0, i).reduce((s, p) => s + p.value, 0))

// 0 degrees is 12 o'clock, clockwise.
function arc(cx: number, cy: number, r: number, from: number, to: number) {
  const at = (a: number) => [cx + r * Math.sin((a * Math.PI) / 180), cy - r * Math.cos((a * Math.PI) / 180)]
  const [x0, y0] = at(from)
  const [x1, y1] = at(to)
  return `M ${x0} ${y0} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x1} ${y1}`
}

export function Ring({
  children,
  dashed,
  size,
  slices,
  stroke,
  total,
}: {
  children?: ReactNode
  dashed?: boolean
  size: number
  slices: Slice[]
  stroke: number
  total: number
}) {
  const k = useChartColors()
  const c = size / 2
  const r = c - stroke / 2
  const gap = slices.length > 1 ? 1.5 : 0 // degrees of air between slices
  const from = starts(slices).map((v) => (v / total) * 360)
  return (
    <View style={{ height: size, width: size }}>
      <Svg height={size} width={size}>
        <Circle
          cx={c}
          cy={c}
          fill="none"
          r={r}
          stroke={dashed ? k.line : k.track}
          strokeDasharray={dashed ? '3 4' : undefined}
          strokeWidth={dashed ? 1 : stroke}
        />
        {total > 0
          ? slices.map((s, i) => {
              const sweep = (Math.min(s.value, total) / total) * 360
              if (sweep >= 359.9)
                return <Circle cx={c} cy={c} fill="none" key={i} r={r} stroke={s.color} strokeWidth={stroke} />
              if (sweep - gap <= 0.2) return null
              return (
                <Path
                  d={arc(c, c, r, from[i], from[i] + sweep - gap)}
                  fill="none"
                  key={i}
                  stroke={s.color}
                  strokeWidth={stroke}
                />
              )
            })
          : null}
      </Svg>
      <View className="absolute inset-0 items-center justify-center">{children}</View>
    </View>
  )
}

// --- Price gaps: one bar per active pool around the main pool's price ---

export type GapRow = { gap: number; label: string; main: boolean; off: boolean }

const GAP_ROW = 38
const GAP_REACH = 34 // % of the width the biggest gap may take on its side; the rest is for its label

export function GapChart({ rows }: { rows: GapRow[] }) {
  const k = useChartColors()
  const max = Math.max(2, ...rows.map((r) => Math.abs(r.gap)))
  const x = (g: number) => 50 + (g / max) * GAP_REACH
  const h = rows.length * GAP_ROW
  return (
    <Svg height={h + 18} width="100%">
      {/* The ±1% band: pools inside it agree with the main pool. */}
      <Rect fill={k.band} height={h} width={`${x(1) - x(-1)}%`} x={`${x(-1)}%`} y={0} />
      <Line stroke={k.fg} strokeWidth={1} x1="50%" x2="50%" y1={0} y2={h} />
      {rows.map((r, i) => {
        const y = i * GAP_ROW
        const end = x(r.gap)
        const color = r.main ? k.accent : r.off ? k.warn : k.grey[1]
        return (
          <G key={i}>
            <SvgText fill={k.muted} fontSize={11} x={0} y={y + 12}>
              {r.label.length > 44 ? `${r.label.slice(0, 43)}…` : r.label}
            </SvgText>
            {r.main ? (
              <Circle cx="50%" cy={y + 25} fill={k.accent} r={4} />
            ) : (
              <Rect fill={color} height={7} width={`${Math.abs(end - 50)}%`} x={`${Math.min(end, 50)}%`} y={y + 21.5} />
            )}
            <SvgText
              dx={r.gap >= 0 ? 7 : -7}
              fill={k.fg}
              fontSize={11}
              fontWeight={r.off ? 'bold' : 'normal'}
              textAnchor={r.gap >= 0 ? 'start' : 'end'}
              x={`${end}%`}
              y={y + 29}
            >
              {r.main ? 'main pool' : gapPct(r.gap)}
            </SvgText>
          </G>
        )
      })}
      <SvgText fill={k.muted} fontSize={10} textAnchor="middle" x="50%" y={h + 13}>
        ±1% band: agrees with the main pool
      </SvgText>
      <SvgText fill={k.muted} fontSize={10} x={0} y={h + 13}>
        cheaper
      </SvgText>
      <SvgText fill={k.muted} fontSize={10} textAnchor="end" x="100%" y={h + 13}>
        pricier
      </SvgText>
    </Svg>
  )
}

// --- Trade cost: price impact against trade size, selling and buying ---

const NICE = [1, 2, 5, 10, 20, 50, 100]
const COST_H = 176
const TOP = 34
const BASE = COST_H - 26
const SIDES = ['sell', 'buy'] as const

// "No route" is a finding; "couldn't check" means Jupiter didn't answer. Neither is plotted as zero.
export const costLabel = (p: DepthPoint | undefined) =>
  !p || p.status === 'failed'
    ? 'couldn’t check'
    : p.status === 'no route' || p.costPct == null
      ? 'no route'
      : p.costPct < 0.05
        ? '<0.1%'
        : pct(p.costPct)

const ok = (p: DepthPoint | undefined): p is DepthPoint & { costPct: number } => p?.status === 'ok' && p.costPct != null

export function CostChart({ points }: { points: DepthPoint[] }) {
  const k = useChartColors()
  const sizes = [...new Set(points.map((p) => p.sizeUsd))].sort((a, b) => a - b)
  const find = (side: DepthPoint['side'], s: number) => points.find((p) => p.side === side && p.sizeUsd === s)
  const max = Math.max(0, ...points.filter(ok).map((p) => p.costPct))
  const top = NICE.find((n) => n >= max) ?? 100
  // Sizes sit on a log scale, so $10K is drawn nearer $50K than $1K, as it is.
  const lo = Math.log(sizes[0] ?? 1)
  const hi = Math.log(sizes[sizes.length - 1] ?? 1)
  const x = (s: number) => (hi > lo ? 16 + ((Math.log(s) - lo) / (hi - lo)) * 74 : 53)
  const y = (v: number) => BASE - (Math.max(0, Math.min(v, top)) / top) * (BASE - TOP)
  const color = (side: DepthPoint['side']) => (side === 'sell' ? k.sell : k.buy)
  const other = (side: DepthPoint['side']) => (side === 'sell' ? 'buy' : 'sell')
  // A value sits above its point; when the two sides are close, the costlier one stacks on top.
  const labelY = (side: DepthPoint['side'], v: number, s: number) => {
    const q = find(other(side), s)
    const own = y(v) - 9
    if (!ok(q) || Math.abs(y(q.costPct) - y(v)) >= 22) return own
    const high = Math.min(own, y(q.costPct) - 9)
    return v > q.costPct || (v === q.costPct && side === 'sell') ? high - 13 : high
  }
  const edge = (i: number) => (sizes.length > 1 && i === sizes.length - 1 ? 'end' : i === 0 ? 'start' : 'middle')

  return (
    <Svg height={COST_H} width="100%">
      <Line stroke={k.line} strokeDasharray="2 4" strokeWidth={1} x1="12%" x2="100%" y1={TOP} y2={TOP} />
      <Line stroke={k.fg} strokeWidth={1} x1="12%" x2="100%" y1={BASE} y2={BASE} />
      <SvgText fill={k.muted} fontSize={10} x={0} y={TOP + 4}>
        {top}%
      </SvgText>
      <SvgText fill={k.muted} fontSize={10} x={0} y={BASE + 4}>
        0%
      </SvgText>
      {sizes.map((s) => (
        <SvgText fill={k.muted} fontSize={11} key={s} textAnchor="middle" x={`${x(s)}%`} y={BASE + 18}>
          {usd(s)}
        </SvgText>
      ))}
      {/* Marks first, then every label on top. A line only joins neighbouring sizes that both have a quote. */}
      {SIDES.map((side) =>
        sizes.map((s, i) => {
          const p = find(side, s)
          const prev = i > 0 ? find(side, sizes[i - 1]) : undefined
          if (!ok(p)) return null
          return (
            <G key={`${side}${s}`}>
              {ok(prev) ? (
                <Line
                  stroke={color(side)}
                  // Selling is drawn first and wider, so it still shows when the buying line runs on top of it.
                  strokeWidth={side === 'sell' ? 3 : 1.5}
                  x1={`${x(sizes[i - 1])}%`}
                  x2={`${x(s)}%`}
                  y1={y(prev.costPct)}
                  y2={y(p.costPct)}
                />
              ) : null}
              <Circle cx={`${x(s)}%`} cy={y(p.costPct)} fill={color(side)} r={3.5} />
            </G>
          )
        }),
      )}
      {SIDES.map((side) =>
        sizes.map((s, i) => {
          const p = find(side, s)
          if (ok(p))
            return (
              <HaloText color={color(side)} key={`${side}${s}`} x={`${x(s)}%`} y={labelY(side, p.costPct, s)}>
                {costLabel(p)}
              </HaloText>
            )
          // Neighbouring sizes with the same answer share one label, or "no route" at $10K and $50K overprint.
          const same = (j: number) =>
            j >= 0 && j < sizes.length && !ok(find(side, sizes[j])) && costLabel(find(side, sizes[j])) === costLabel(p)
          if (same(i - 1)) return null
          // Out of the other side's way: low if its point sits high, high otherwise.
          const q = find(other(side), s)
          const low = ok(q) && y(q.costPct) < (TOP + BASE) / 2
          const row = side === 'sell' ? 0 : 1
          return (
            <HaloText
              anchor={edge(i)}
              color={color(side)}
              key={`${side}${s}`}
              x={`${x(s)}%`}
              y={low ? BASE - 8 - (1 - row) * 13 : TOP - 16 + row * 13}
            >
              {`${side === 'sell' ? 'selling' : 'buying'}: ${costLabel(p)}${same(i + 1) ? ` from ${usd(s)}` : ''}`}
            </HaloText>
          )
        }),
      )}
    </Svg>
  )
}

// Text with a rim of card colour behind it, so it stays legible where it crosses a line.
function HaloText({
  anchor = 'middle',
  children,
  color,
  x,
  y,
}: {
  anchor?: 'start' | 'middle' | 'end'
  children: string
  color: string
  x: string
  y: number
}) {
  const k = useChartColors()
  return (
    <G>
      <SvgText
        fill={k.surface}
        fontSize={11}
        fontWeight="bold"
        stroke={k.surface}
        strokeLinejoin="round"
        strokeWidth={4}
        textAnchor={anchor}
        x={x}
        y={y}
      >
        {children}
      </SvgText>
      <SvgText fill={color} fontSize={11} fontWeight="bold" textAnchor={anchor} x={x} y={y}>
        {children}
      </SvgText>
    </G>
  )
}

// --- Bars: bought vs sold, wallets, the volume split ---

// Bought grows left from the centre line, sold grows right, on one shared scale.
export function SplitBar({ left, right }: { left: number; right: number }) {
  const k = useChartColors()
  const max = Math.max(left, right) || 1
  return (
    <Svg height={22} width="100%">
      <Rect fill={k.buy} height={14} width={`${(left / max) * 50}%`} x={`${50 - (left / max) * 50}%`} y={4} />
      <Rect fill={k.sell} height={14} width={`${(right / max) * 50}%`} x="50%" y={4} />
      <Line stroke={k.fg} strokeWidth={1} x1="50%" x2="50%" y1={0} y2={22} />
    </Svg>
  )
}

// A share of a shared maximum, drawn on a faint full-length track so the zero end is visible.
export function ShareBar({ color, share }: { color: string; share: number }) {
  const k = useChartColors()
  return (
    <Svg height={6} width="100%">
      <Rect fill={k.track} height={6} width="100%" />
      <Rect fill={color} height={6} width={`${Math.max(0, Math.min(1, share)) * 100}%`} />
    </Svg>
  )
}

export function StackBar({ parts }: { parts: Slice[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1
  const x = starts(parts)
  return (
    <Svg height={14} width="100%">
      {parts.map((p, i) => (
        <Rect fill={p.color} height={14} key={i} width={`${(p.value / total) * 100}%`} x={`${(x[i] / total) * 100}%`} />
      ))}
    </Svg>
  )
}

// --- Price: closes as a line over the start price, volume as bars underneath ---

const PRICE_H = 140
const VOL_H = 32
const PAD = 6

export function PriceChart({ points, up }: { points: ChartPoint[]; up: boolean }) {
  const k = useChartColors()
  // Path data needs pixels, not percentages, so the line waits for the card's width.
  const [w, setW] = useState(0)
  const closes = points.map((p) => p.close)
  const lo = Math.min(...closes)
  const hi = Math.max(...closes)
  const t0 = points[0]?.t ?? 0
  const t1 = points[points.length - 1]?.t ?? 0
  const maxVol = Math.max(0, ...points.map((p) => p.volume)) || 1
  const x = (t: number) => (t1 > t0 ? ((t - t0) / (t1 - t0)) * w : w / 2)
  // A flat price sits mid-height instead of on the floor.
  const y = (v: number) => (hi > lo ? PAD + (1 - (v - lo) / (hi - lo)) * (PRICE_H - 2 * PAD) : PRICE_H / 2)
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.close).toFixed(1)}`).join('')
  // Capped, so a quiet day's handful of candles doesn't draw slabs.
  const bar = Math.min(8, Math.max(1, w / points.length - 1))
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: PRICE_H + VOL_H + PAD }}>
      {w > 0 ? (
        <Svg height={PRICE_H + VOL_H + PAD} width={w}>
          <Line
            stroke={k.line}
            strokeDasharray="2 4"
            strokeWidth={1}
            x1={0}
            x2={w}
            y1={y(closes[0])}
            y2={y(closes[0])}
          />
          <Path d={d} fill="none" stroke={up ? k.buy : k.sell} strokeLinejoin="round" strokeWidth={2} />
          {points.map((p) =>
            p.volume > 0 ? (
              <Rect
                fill={k.grey[1]}
                height={Math.max(1, (p.volume / maxVol) * VOL_H)}
                key={p.t}
                width={bar}
                x={Math.min(w - bar, Math.max(0, x(p.t) - bar / 2))}
                y={PRICE_H + PAD + VOL_H - Math.max(1, (p.volume / maxVol) * VOL_H)}
              />
            ) : null,
          )}
        </Svg>
      ) : null}
    </View>
  )
}
