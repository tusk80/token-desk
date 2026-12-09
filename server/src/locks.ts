// Token locks and vesting on Streamflow and Jupiter Lock: how much of a token is held back, until when, and
// whether whoever made a lock can take it back early. Pure: decoders and the summary. The API does the fetching.
// Layouts: Streamflow from its SDK's offsets (checked against its decoder on mainnet accounts), Jupiter Lock
// from the program's on-chain Anchor IDL.

import { PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";

export const STREAMFLOW = "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m";
export const JUPITER_LOCK = "LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn";

// Search filters and the byte ranges worth fetching (dataSlice), to keep answers small.
export const STREAMFLOW_QUERY = {
  mintAt: 177,
  openAt: 671, // `closed` flag: 0 while the contract is open
  slice: { offset: 17, length: 446 }, // withdrawn amount .. permission flags
};
export const JUPITER_QUERY = {
  size: 296,
  discriminator: "hteFiUjrzUz", // sha256("account:VestingEscrow")[0..8], base58
  mintAt: 40,
  slice: { offset: 8, length: 200 }, // recipient .. cancelled_at
};

export interface Lock {
  source: "Streamflow" | "Jupiter Lock";
  address: string;
  maker: string; // who funded it: Streamflow's sender, Jupiter's creator
  recipient: string;
  total: bigint;
  cliff: number; // unix seconds: nothing unlocks before it
  cliffAmount: bigint;
  period: number; // seconds between later unlocks; 0 = none
  perPeriod: bigint;
  end: number; // everything unlocked by then
  kind: "lock" | "vesting";
  cancelable: boolean; // the maker can take back what hasn't unlocked
  cancelled: boolean;
}

// Past this a date means "never" (some locks are made to never fully unlock): no invented calendar dates.
export const NEVER = 32_503_680_000; // year 3000
const at = (b: Buffer, offset: number) => Math.min(Number(b.readBigUInt64LE(offset)), NEVER);
const big = (b: Buffer, offset: number) => b.readBigUInt64LE(offset);
const key = (b: Buffer, offset: number) => new PublicKey(b.subarray(offset, offset + 32)).toBase58();

// `slice` starts at Streamflow byte 17 (STREAMFLOW_QUERY.slice).
export function decodeStreamflow(address: string, slice: Uint8Array): Lock {
  const b = Buffer.from(slice);
  const o = (absolute: number) => absolute - STREAMFLOW_QUERY.slice.offset;
  const deposited = big(b, o(417));
  const cliffAmount = big(b, o(449));
  const flag = (absolute: number) => b[o(absolute)] === 1;
  const [cancelBySender, cancelByRecipient, autoWithdraw, transferBySender, , canTopup] = [457, 458, 459, 460, 461, 462].map(flag);
  // Streamflow's own rule for calling a stream a lock (isTokenLock in its SDK).
  const isLock = !canTopup && !autoWithdraw && !cancelBySender && !cancelByRecipient && !transferBySender && cliffAmount >= deposited - 1n;
  return {
    source: "Streamflow",
    address,
    maker: key(b, o(49)),
    recipient: key(b, o(113)),
    total: deposited,
    cliff: at(b, o(441)),
    cliffAmount,
    period: at(b, o(425)),
    perPeriod: big(b, o(433)),
    end: at(b, o(33)),
    kind: isLock ? "lock" : "vesting",
    cancelable: cancelBySender,
    cancelled: at(b, o(25)) > 0,
  };
}

// `slice` starts at Jupiter Lock byte 8 (JUPITER_QUERY.slice).
export function decodeJupiter(address: string, slice: Uint8Array): Lock {
  const b = Buffer.from(slice);
  const o = (absolute: number) => absolute - JUPITER_QUERY.slice.offset;
  const cliff = at(b, o(144));
  const period = at(b, o(152));
  const cliffAmount = big(b, o(160));
  const perPeriod = big(b, o(168));
  const periods = big(b, o(176));
  const cancelMode = b[o(138)]; // 0 nobody, 1 creator, 2 recipient, 3 either
  return {
    source: "Jupiter Lock",
    address,
    maker: key(b, o(72)),
    recipient: key(b, o(8)),
    total: cliffAmount + perPeriod * periods,
    cliff,
    cliffAmount,
    period,
    perPeriod,
    end: Math.min(cliff + period * Number(periods), NEVER),
    kind: periods === 0n || perPeriod === 0n ? "lock" : "vesting",
    cancelable: cancelMode === 1 || cancelMode === 3,
    cancelled: at(b, o(200)) > 0,
  };
}

// Unlocked by time t: nothing before the cliff, the cliff amount at it, then one period's amount each period.
export function unlocked(l: Lock, t: number): bigint {
  if (t < l.cliff) return 0n;
  if (t >= l.end) return l.total;
  const periods = l.period > 0 ? BigInt(Math.floor((t - l.cliff) / l.period)) : 0n;
  const u = l.cliffAmount + periods * l.perPeriod;
  return u > l.total ? l.total : u;
}

// The next moment more of it unlocks, and how much, or null when it's all out.
export function nextUnlock(l: Lock, now: number): { at: number; raw: bigint } | null {
  const done = unlocked(l, now);
  if (done >= l.total) return null;
  let t: number;
  if (now < l.cliff) t = l.cliff;
  else if (l.period > 0) t = l.cliff + (Math.floor((now - l.cliff) / l.period) + 1) * l.period;
  else t = l.end;
  if (t > l.end) t = l.end;
  return { at: t, raw: unlocked(l, t) - done };
}

export type SourceStatus = { name: Lock["source"]; status: "ok" | "too many" | "failed"; found: number };

export interface TokenLocks {
  sources: SourceStatus[];
  locked: string; // raw units still locked now, across the sources that answered
  lockedPct: number | null; // of the current supply
  count: number; // locks with something still locked
  cancelable: { count: number; raw: string }; // of those, ones their maker can take back early
  nextUnlock: { at: number; raw: string } | null; // earliest upcoming unlock of 0.01%+ of supply, summed over locks unlocking then
  allUnlockedAt: number | null; // null when nothing is locked, or when some lock never fully unlocks
  neverUnlock: number; // locks that never fully unlock
  biggest: { source: Lock["source"]; address: string; recipient: string; raw: string; until: number; kind: Lock["kind"]; cancelable: boolean }[];
}

export function summarize(locks: Lock[], sources: SourceStatus[], supply: bigint, now: number): TokenLocks {
  const live = locks.filter((l) => !l.cancelled).map((l) => ({ l, left: l.total - unlocked(l, now) })).filter((x) => x.left > 0n);
  const locked = live.reduce((s, x) => s + x.left, 0n);
  const cancelable = live.filter((x) => x.l.cancelable);
  const events = live.map((x) => nextUnlock(x.l, now)).filter((e): e is { at: number; raw: bigint } => !!e);
  // Dust unlocks every day on big tokens; the next one worth a holder's attention is 0.01% of supply or more.
  const worth = (at: number) => events.filter((e) => e.at === at).reduce((s, e) => s + e.raw, 0n) * 10_000n >= supply;
  const first = [...new Set(events.map((e) => e.at))].sort((a, b) => a - b).find(worth) ?? null;
  return {
    sources,
    locked: locked.toString(),
    lockedPct: supply > 0n ? Number((locked * 1_000_000n) / supply) / 10_000 : null,
    count: live.length,
    cancelable: { count: cancelable.length, raw: cancelable.reduce((s, x) => s + x.left, 0n).toString() },
    nextUnlock: first == null ? null : { at: first, raw: events.filter((e) => e.at === first).reduce((s, e) => s + e.raw, 0n).toString() },
    allUnlockedAt: live.length && live.every((x) => x.l.end < NEVER) ? Math.max(...live.map((x) => x.l.end)) : null,
    neverUnlock: live.filter((x) => x.l.end >= NEVER).length,
    biggest: [...live]
      .sort((a, b) => (b.left > a.left ? 1 : b.left < a.left ? -1 : 0))
      .slice(0, 3)
      .map(({ l, left }) => ({ source: l.source, address: l.address, recipient: l.recipient, raw: left.toString(), until: l.end, kind: l.kind, cancelable: l.cancelable })),
  };
}
