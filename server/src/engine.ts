// Token Desk engine: pure functions from raw CoinGecko on-chain data to what a token team needs.
// Every number is stated from the watched token's side, and every window is the real one.

// --- Raw CoinGecko shapes (only the fields we read) ---

export interface RawPool {
  attributes: {
    name: string;
    address: string;
    base_token_price_usd?: string | null;
    quote_token_price_usd?: string | null;
    reserve_in_usd?: string | null;
    pool_created_at?: string | null;
    volume_usd?: Record<string, string | null>;
    transactions?: Record<string, { buys?: number; sells?: number; buyers?: number; sellers?: number }>;
  };
  relationships: {
    base_token: { data: { id: string } };
    quote_token: { data: { id: string } };
    dex?: { data: { id: string } };
  };
}

export interface RawTrade {
  attributes: {
    block_number: number;
    block_timestamp: string;
    tx_hash: string;
    tx_from_address: string;
    from_token_address: string;
    to_token_address: string;
    volume_in_usd: string;
    is_anomalous?: boolean | null;
  };
}

// --- Pools ---

export interface Pool {
  address: string;
  name: string;
  dex: string;
  pair: string; // the other token's symbol
  side: "base" | "quote";
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  volume1hUsd: number | null;
  buys1h: number; // of the watched token
  sells1h: number;
  createdAt: string | null;
}

const num = (s: string | number | null | undefined): number | null => {
  if (s === null || s === undefined || s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

// CoinGecko states a pool's price, buys and sells for its base token. When our token is the
// quote side (MET / JUP for JUP), the price is the other column and a pool "buy" sells ours.
export function normalizePools(raw: RawPool[], mint: string): Pool[] {
  const id = `solana_${mint}`;
  const out: Pool[] = [];
  for (const p of raw) {
    const a = p.attributes;
    const side = p.relationships.base_token.data.id === id ? "base" : p.relationships.quote_token.data.id === id ? "quote" : null;
    if (!side) continue;
    const [baseSym, quoteSym] = a.name.split(" / ");
    const h1 = a.transactions?.h1;
    out.push({
      address: a.address,
      name: a.name,
      dex: p.relationships.dex?.data.id ?? "",
      pair: (side === "base" ? quoteSym : baseSym)?.split(" ")[0] ?? "",
      side,
      priceUsd: num(side === "base" ? a.base_token_price_usd : a.quote_token_price_usd),
      liquidityUsd: num(a.reserve_in_usd),
      volume24hUsd: num(a.volume_usd?.h24),
      volume1hUsd: num(a.volume_usd?.h1),
      buys1h: (side === "base" ? h1?.buys : h1?.sells) ?? 0,
      sells1h: (side === "base" ? h1?.sells : h1?.buys) ?? 0,
      createdAt: a.pool_created_at ?? null,
    });
  }
  return out;
}

// --- Price gaps between pools ---

export interface Gap {
  address: string;
  name: string;
  dex: string;
  priceUsd: number;
  gapPct: number; // vs the reference pool
}

export interface Gaps {
  reference: { address: string; name: string; priceUsd: number } | null;
  gaps: Gap[]; // only pools at least MIN_GAP_PCT off
  compared: number;
  skipped: { name: string; why: string }[];
}

export const MIN_GAP_PCT = 1;
const MIN_GAP_POOL_USD = 5_000;

// Spam pools against fake tickers can claim billions (seen on USDC: 19 pools at $0.9B to $10B each, when CoinGecko puts
// all of USDC's pools at $293M). A pool claiming over 2.5x the token's whole reserve, and over $1M, is left out: a
// token's only pool counts both sides, so about 2x; real pools of busy tokens sit far under 1x; the floor keeps small
// tokens out of it entirely.
export function plausiblePools(pools: Pool[], totalReserveUsd: number | null): { pools: Pool[]; dropped: number } {
  if (!totalReserveUsd || totalReserveUsd <= 0) return { pools, dropped: 0 };
  const kept = pools.filter((p) => (p.liquidityUsd ?? 0) <= Math.max(2.5 * totalReserveUsd, 1_000_000));
  return { pools: kept, dropped: pools.length - kept.length };
}

// Only pools with real money that traded in the last hour are compared: a quiet pool's price is
// just its last trade, and a $50 pool's price means nothing. The deepest pool is the reference.
export function priceGaps(pools: Pool[]): Gaps {
  const skipped: Gaps["skipped"] = [];
  const live = pools.filter((p) => {
    if (p.priceUsd == null || p.priceUsd <= 0) return skipped.push({ name: p.name, why: "no price" }), false; // 0 can't be divided by
    if ((p.liquidityUsd ?? 0) < MIN_GAP_POOL_USD) return skipped.push({ name: p.name, why: "under $5K" }), false;
    if (p.buys1h + p.sells1h === 0) return skipped.push({ name: p.name, why: "no trades in the last hour" }), false;
    return true;
  });
  if (live.length === 0) return { reference: null, gaps: [], compared: 0, skipped };
  const ref = live.reduce((a, b) => ((b.liquidityUsd ?? 0) > (a.liquidityUsd ?? 0) ? b : a));
  const gaps = live
    .filter((p) => p !== ref)
    .map((p) => ({ address: p.address, name: p.name, dex: p.dex, priceUsd: p.priceUsd!, gapPct: (p.priceUsd! / ref.priceUsd! - 1) * 100 }))
    .filter((g) => Math.abs(g.gapPct) >= MIN_GAP_PCT)
    .sort((a, b) => Math.abs(b.gapPct) - Math.abs(a.gapPct));
  return { reference: { address: ref.address, name: ref.name, priceUsd: ref.priceUsd! }, gaps, compared: live.length, skipped };
}

// --- Wallet flow from recent trades ---

export interface Trade {
  pool: string;
  wallet: string;
  side: "buy" | "sell"; // of the watched token
  usd: number;
  at: string;
  block: number;
  tx: string;
  anomalous: boolean;
}

export function normalizeTrades(raw: RawTrade[], mint: string, pool: string): Trade[] {
  const out: Trade[] = [];
  for (const t of raw) {
    const a = t.attributes;
    const side = a.to_token_address === mint ? "buy" : a.from_token_address === mint ? "sell" : null;
    const usd = num(a.volume_in_usd);
    if (!side || usd == null) continue;
    out.push({ pool, wallet: a.tx_from_address, side, usd, at: a.block_timestamp, block: a.block_number, tx: a.tx_hash, anomalous: !!a.is_anomalous });
  }
  return out;
}

export interface WalletFlow {
  wallet: string;
  boughtUsd: number;
  soldUsd: number;
  buys: number;
  sells: number;
  firstAt: string;
  lastAt: string;
}

export interface Window {
  pool: string;
  trades: number;
  from: string;
  to: string;
}

export interface Flow {
  windows: Window[]; // per pool: the latest trades CoinGecko returns, so busy pools cover less time
  boughtUsd: number;
  soldUsd: number;
  buyers: number;
  sellers: number;
  topSellers: (WalletFlow & { sliced: boolean })[]; // by net sold
  topBuyers: WalletFlow[]; // by net bought
  washEvidence: WashEvidence;
}

export interface WashEvidence {
  // Wallets that bought and sold back to roughly flat IN ONE POOL: volume without a change in who
  // holds the coin. Per pool, because buying in one pool and selling in another is arbitrage.
  roundTrippers: (WalletFlow & { pool: string; netPct: number })[];
  roundTripUsd: number; // their buys + sells in that pool
  roundTripWallets: number; // all of them; the list above keeps the top 5
  sameBlockWallets: { wallet: string; blocks: number }[]; // both ways in one pool in one block: a bot
  sameBlockCount: number; // all of them; the list above keeps the top 5
  // Bought in one pool and sold in another: bots keeping the pools' prices in line. Real trades.
  arbitrage: { wallets: number; usd: number };
  anomalous: { trades: number; usd: number }; // trades CoinGecko itself marks as anomalous
  totalUsd: number;
}

const MIN_ROUND_TRIP_USD = 500;
const ROUND_TRIP_NET_PCT = 10;
export const SLICED_SELLS = 3;

export function walletFlow(trades: Trade[]): Flow {
  const by = new Map<string, WalletFlow>();
  const windows = new Map<string, Window>();
  let boughtUsd = 0;
  let soldUsd = 0;
  for (const t of trades) {
    const w = by.get(t.wallet) ?? { wallet: t.wallet, boughtUsd: 0, soldUsd: 0, buys: 0, sells: 0, firstAt: t.at, lastAt: t.at };
    if (t.side === "buy") (w.boughtUsd += t.usd), w.buys++, (boughtUsd += t.usd);
    else (w.soldUsd += t.usd), w.sells++, (soldUsd += t.usd);
    if (t.at < w.firstAt) w.firstAt = t.at;
    if (t.at > w.lastAt) w.lastAt = t.at;
    by.set(t.wallet, w);
    const win = windows.get(t.pool) ?? { pool: t.pool, trades: 0, from: t.at, to: t.at };
    win.trades++;
    if (t.at < win.from) win.from = t.at;
    if (t.at > win.to) win.to = t.at;
    windows.set(t.pool, win);
  }
  const all = [...by.values()];
  const net = (w: WalletFlow) => w.soldUsd - w.boughtUsd;
  return {
    windows: [...windows.values()],
    boughtUsd,
    soldUsd,
    buyers: all.filter((w) => w.buys > 0).length,
    sellers: all.filter((w) => w.sells > 0).length,
    topSellers: all
      .filter((w) => net(w) > 0)
      .sort((a, b) => net(b) - net(a))
      .slice(0, 5)
      .map((w) => ({ ...w, sliced: w.sells >= SLICED_SELLS })),
    topBuyers: all
      .filter((w) => net(w) < 0)
      .sort((a, b) => net(a) - net(b))
      .slice(0, 5),
    washEvidence: washEvidence(trades, boughtUsd + soldUsd),
  };
}

function washEvidence(trades: Trade[], totalUsd: number): WashEvidence {
  // Per wallet per pool, and per wallet per pool per block.
  const perPool = new Map<string, WalletFlow & { pool: string }>();
  const sides = new Map<string, Set<string>>();
  const poolsBySide = new Map<string, { buy: Set<string>; sell: Set<string>; usd: number }>();
  for (const t of trades) {
    const k = `${t.wallet}|${t.pool}`;
    const w = perPool.get(k) ?? { wallet: t.wallet, pool: t.pool, boughtUsd: 0, soldUsd: 0, buys: 0, sells: 0, firstAt: t.at, lastAt: t.at };
    if (t.side === "buy") (w.boughtUsd += t.usd), w.buys++;
    else (w.soldUsd += t.usd), w.sells++;
    if (t.at < w.firstAt) w.firstAt = t.at;
    if (t.at > w.lastAt) w.lastAt = t.at;
    perPool.set(k, w);
    const b = `${k}|${t.block}`;
    (sides.get(b) ?? sides.set(b, new Set()).get(b)!).add(t.side);
    const p = poolsBySide.get(t.wallet) ?? { buy: new Set(), sell: new Set(), usd: 0 };
    p[t.side].add(t.pool);
    p.usd += t.usd;
    poolsBySide.set(t.wallet, p);
  }

  const roundTrippers = [...perPool.values()]
    .filter((w) => w.buys > 0 && w.sells > 0)
    .map((w) => ({ ...w, netPct: (Math.abs(w.boughtUsd - w.soldUsd) / (w.boughtUsd + w.soldUsd)) * 100 }))
    .filter((w) => w.boughtUsd + w.soldUsd >= MIN_ROUND_TRIP_USD && w.netPct <= ROUND_TRIP_NET_PCT)
    .sort((a, b) => b.boughtUsd + b.soldUsd - (a.boughtUsd + a.soldUsd));
  const washers = new Set(roundTrippers.map((w) => w.wallet));

  const blocks = new Map<string, number>();
  for (const [k, s] of sides) if (s.size === 2) blocks.set(k.split("|")[0], (blocks.get(k.split("|")[0]) ?? 0) + 1);

  // Bought in one pool, sold in a different one, and not already counted as washing.
  const arbs = [...poolsBySide].filter(
    ([wallet, p]) => !washers.has(wallet) && p.usd >= MIN_ROUND_TRIP_USD && [...p.buy].some((pool) => [...p.sell].some((s) => s !== pool)),
  );

  const anomalous = trades.filter((t) => t.anomalous);
  return {
    roundTrippers: roundTrippers.slice(0, 5),
    roundTripUsd: roundTrippers.reduce((s, w) => s + w.boughtUsd + w.soldUsd, 0),
    roundTripWallets: washers.size,
    sameBlockWallets: [...blocks].map(([wallet, n]) => ({ wallet, blocks: n })).sort((a, b) => b.blocks - a.blocks).slice(0, 5),
    sameBlockCount: blocks.size,
    arbitrage: { wallets: arbs.length, usd: arbs.reduce((s, [, p]) => s + p.usd, 0) },
    anomalous: { trades: anomalous.length, usd: anomalous.reduce((s, t) => s + t.usd, 0) },
    totalUsd,
  };
}

// --- Depth: what selling or buying a given size really costs, from Jupiter quotes ---

export interface DepthPoint {
  sizeUsd: number;
  side: "sell" | "buy";
  costPct: number | null; // share of the size lost to price impact; null unless status is "ok"
  status: "ok" | "no route" | "failed"; // "failed" = Jupiter didn't answer: unknown, not "no route"
}

export const DEPTH_SIZES_USD = [1_000, 10_000, 50_000];
export const DEPTH_REF_USD = 100;

// Measured against a tiny quote on the same route, not CoinGecko's price: the market price can
// lag the pools by a few tenths of a percent, which would swamp the depth of a liquid coin.
// Works for both sides: out per dollar at this size vs out per dollar at the reference size.
export function depthCost(sizeUsd: number, sizeOut: string, refUsd: number, refOut: string): number {
  return (1 - Number(sizeOut) / sizeUsd / (Number(refOut) / refUsd)) * 100;
}

// --- Named top holders (CoinGecko Analyst: /tokens/{address}/top_holders) ---

export interface TopHolder {
  rank: number;
  address: string; // the holding wallet (owner), not its token account
  label: string | null; // CoinGecko's name for it, e.g. an exchange; null when unknown
  pct: number | null; // of the supply
  valueUsd: number | null;
}

export function normalizeHolders(raw: unknown): TopHolder[] | null {
  const list = (raw as any)?.data?.attributes?.holders;
  if (!Array.isArray(list)) return null;
  return list
    .filter((h: any) => typeof h?.address === "string")
    .map((h: any) => ({ rank: Number(h.rank), address: h.address, label: h.label || null, pct: num(h.percentage), valueUsd: num(h.value) }));
}
