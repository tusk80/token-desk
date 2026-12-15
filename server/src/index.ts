// Token Desk API: CoinGecko + Solana + Jupiter, so the app holds no keys.
//   GET /api/desk?mint=           token, authorities, every pool, price gaps
//   GET /api/flow?mint=&pools=a,b  wallet flow and wash evidence from recent trades (max 3 pools)
//   GET /api/depth?mint=          what selling/buying $1K/$10K/$50K really costs (Jupiter quotes)
//   GET /api/chart?mint=&pool=&range=  the token's price and volume in one pool over 1d, 7d or 30d
//   GET /api/vault?mint=&wallet=  the team's vault: what it holds, its rules, pending moves (Squads v4)
//   GET /api/locks?mint=          Streamflow and Jupiter Lock locks and vesting: how much is held back, until when
//   POST /api/vault/{lock,propose,vote,execute}?mint=   unsigned vault transactions for the phone to sign

import * as multisig from "@sqds/multisig";
import { Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { DEPTH_REF_USD, DEPTH_SIZES_USD, depthCost, normalizeHolders, normalizePools, normalizeTrades, plausiblePools, priceGaps, walletFlow, type DepthPoint, type RawPool, type RawTrade } from "./engine";
import {
  InputError,
  buildExecute,
  buildLock,
  buildPropose,
  buildVote,
  decodeMultisig,
  parseKey,
  parseLock,
  parsePropose,
  parseVote,
  proposalAddresses,
  proposalIndexes,
  readVault,
  tokenAccountAmount,
  tokenAccountOf,
  tokenAccountOwner,
  vaultOf,
  type Token,
} from "./vault";
import { demoTokenInstructions, demoTokenSize } from "./demo-token";
import type { TeamVault, VaultLookup } from "./vault-types";
import { JUPITER_LOCK, JUPITER_QUERY, STREAMFLOW, STREAMFLOW_QUERY, decodeJupiter, decodeStreamflow, summarize, type Lock, type SourceStatus, type TokenLocks } from "./locks";

interface Env {
  CG_API_KEY: string;
  CG_PLAN?: string;
  SOLANA_RPC_URL?: string; // secret when keyed (Helius); unset = public node
  JUP_API: string; // the keyless lite API, used when JUP_API_KEY isn't set
  JUP_API_KEY?: string; // secret, free at portal.jup.ag: Jupiter keeps cutting the keyless API's rate limit
  CLUSTER?: string; // "devnet" for the test copy (wrangler env devnet); unset = mainnet
  // Devnet copy only: a throwaway devnet key (JSON byte array) that pays for test tokens. Devnet SOL has no value.
  DEVNET_FAUCET_KEY?: string;
  // Cloudflare rate-limit bindings (wrangler.jsonc), counted per network address.
  RPC_LIMIT?: RateLimit;
  API_LIMIT?: RateLimit;
}

// Cloudflare's binding, counted per location in the background. Its docs call it permissive and eventually
// consistent: a 700-call burst from one address got no 429 on Dec 15, so the in-memory limit below stays the tested
// guard for /rpc. A missing binding or a failed count lets the call through: a broken limiter must not block the app.
async function overLimit(limiter: RateLimit | undefined, req: Request): Promise<boolean> {
  if (!limiter) return false;
  const key = req.headers.get("cf-connecting-ip") ?? "unknown";
  const { success } = await limiter.limit({ key }).catch((e) => {
    console.log("rate limit check failed", e instanceof Error ? e.message : String(e));
    return { success: true };
  });
  return !success;
}

// The devnet copy runs the same code for trying vaults with free test tokens. CoinGecko and Jupiter have no
// devnet market, so it skips them and says so rather than reporting busy sources.
const onDevnet = (env: Env) => env.CLUSTER === "devnet";
const DEVNET_RPC = "https://api.devnet.solana.com";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
// The vault inputs' check: base58 that decodes to exactly 32 bytes, so a bad address is a 400, not a 502 later.
const isAddress = (s: string | null): s is string => {
  try {
    return !!parseKey(s, "");
  } catch {
    return false;
  }
};

// Past this an upstream (CoinGecko, Jupiter, Solana) counts as busy, rather than holding the request open.
const UPSTREAM_MS = 10_000;

class UpstreamError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// shortcut: per-isolate memory cache; a cold isolate refetches. Fine for a demo's traffic.
const memo = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ttlMs: number, make: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await make();
  // shortcut: clears everything past 1,000 entries rather than evicting the oldest; fine at a demo's traffic.
  if (memo.size >= 1_000) memo.clear();
  memo.set(key, { at: Date.now(), value });
  return value;
}

function cg<T>(env: Env, path: string): Promise<T> {
  const pro = env.CG_PLAN === "pro";
  if (onDevnet(env)) return Promise.reject(new UpstreamError(404, "CoinGecko has no devnet data"));
  return cached(path, 60_000, async () => {
    const res = await fetch(`https://${pro ? "pro-api" : "api"}.coingecko.com/api/v3${path}`, {
      headers: { [pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"]: env.CG_API_KEY, accept: "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_MS),
    });
    // Never echo the key: status and path only.
    if (!res.ok) throw new UpstreamError(res.status, `CoinGecko ${res.status} on ${path.split("?")[0]}`);
    return (await res.json()) as T;
  });
}

interface MintState {
  program: "spl-token" | "token-2022" | "other";
  decimals: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  extensions: string[];
  supply: string; // raw units
  name: string | null; // from the token's own metadata, for tokens CoinGecko doesn't list yet
  symbol: string | null;
}

// A keyed RPC (Helius) can be set as the SOLANA_RPC_URL secret; the keyless public node is the fallback.
const PUBLIC_RPC = "https://solana-rpc.publicnode.com";
// A second keyless node with its own rate limit, tried when the first refuses.
const FALLBACK_RPC = "https://api.mainnet-beta.solana.com";

// Public nodes rate-limit Cloudflare's shared IPs now and then; one or two short retries clear most of it.
// shortcut: retries only paper over a shared keyless node; a Helius key in SOLANA_RPC_URL is the real fix.
// The keyed RPC, if SOLANA_RPC_URL is a real URL. A bare key or a typo is ignored (and said once, without its
// value), so one bad secret can't break every chain read.
let warnedBadRpc = false;
export function keyedRpc(env: Env): string | null {
  const u = env.SOLANA_RPC_URL?.trim();
  if (!u) return null;
  if (/^https:\/\/\S+$/.test(u)) return u;
  if (!warnedBadRpc) console.log("SOLANA_RPC_URL is set but isn't an https URL; using the public node");
  warnedBadRpc = true;
  return null;
}

// Secrets never reach a log line: error messages can quote a URL that holds a key.
// Takes whatever was thrown: a non-Error has no .message, and a catch block must not throw on it.
export function redact(env: Env, message: unknown): string {
  let out = message instanceof Error ? message.message : String(message);
  // Trimmed first: a whitespace-only secret would otherwise split on "" and put <secret> between every character.
  for (const secret of [env.SOLANA_RPC_URL, env.CG_API_KEY, env.JUP_API_KEY, env.DEVNET_FAUCET_KEY].map((s) => s?.trim())) if (secret && secret.length >= 8) out = out.split(secret).join("<secret>");
  return out.replace(/https?:\/\/\S+/g, "<url>").replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>");
}

async function rpcPost(env: Env, body: string): Promise<{ status: number; text: string }> {
  for (let attempt = 0; ; attempt++) {
    const url = onDevnet(env) ? keyedRpc(env) || DEVNET_RPC : attempt === 1 ? FALLBACK_RPC : keyedRpc(env) || PUBLIC_RPC;
    // A network error or a timeout (before or during the answer) is a node that didn't answer: retried like a 5xx.
    const { status, text } = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(UPSTREAM_MS) })
      .then(async (r) => ({ status: r.status, text: await r.text() }))
      .catch((e) => {
        console.log("rpc fetch failed", redact(env, e));
        return { status: 502, text: "" };
      });
    // A rate limit (429, a -32005 body) or a node error (5xx) moves on to the next try. Any other answer, a 400 or
    // 413 included, is the request's own: retrying it would only multiply the calls. The one exception: our keyed node
    // refusing us (401/403, a revoked or rotated key) falls back to the public node rather than failing every read.
    const keyRefused = attempt === 0 && !onDevnet(env) && !!keyedRpc(env) && (status === 401 || status === 403);
    const limited = keyRefused || status === 429 || status >= 500 || text.includes('"code":-32005');
    if (!limited || attempt === 2) return { status, text };
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
}

// A minute, the same as vault reads: longer, and a desk kept naming the old wallet as the switch holder after a
// team locked its switches in a vault. Right after a vault action reads skip it, so the team sees its change at once.
async function readMint(env: Env, mint: string, ttlMs = 60_000): Promise<MintState | null> {
  return cached(`mint:${mint}`, ttlMs, async () => {
    const res = await rpcPost(env, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [mint, { encoding: "jsonParsed", commitment: "confirmed" }] }));
    // The RPC URL may hold a key, so it never goes into an error.
    if (res.status !== 200) throw new UpstreamError(res.status, `Solana RPC ${res.status}`);
    const body: any = JSON.parse(res.text);
    // An RPC error (rate limit...) is "couldn't check", never "not a mint": throw so it isn't cached.
    if (body.error) throw new UpstreamError(502, `Solana RPC error ${body.error.code ?? ""}`);
    const acc = body.result?.value;
    const info = acc?.data?.parsed?.type === "mint" ? acc.data.parsed.info : null;
    if (!info) return null;
    return {
      program: acc.owner.startsWith("Tokenz") ? "token-2022" : acc.owner.startsWith("Tokenkeg") ? "spl-token" : "other",
      decimals: info.decimals,
      mintAuthority: info.mintAuthority ?? null,
      freezeAuthority: info.freezeAuthority ?? null,
      extensions: (info.extensions ?? []).map((e: { extension: string }) => e.extension),
      supply: String(info.supply ?? "0"),
      ...tokenMetadata(info),
    };
  });
}

const tokenMetadata = (info: any) => {
  const md = (info.extensions ?? []).find((e: { extension: string }) => e.extension === "tokenMetadata")?.state;
  return { name: md?.name || null, symbol: md?.symbol || null };
};

// Name and symbol from the Metaplex metadata account, for a classic SPL token CoinGecko doesn't list yet.
const METAPLEX = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const metaplexName = (env: Env, mint: string) =>
  cached(`metaplex:${mint}`, 600_000, async () => {
    const [pda] = PublicKey.findProgramAddressSync([Buffer.from("metadata"), METAPLEX.toBuffer(), new PublicKey(mint).toBuffer()], METAPLEX);
    const [acc] = await accounts(env, [pda]);
    if (!acc) return null;
    const b = Buffer.from(acc.data);
    // key u8, update authority, mint, then name and symbol as u32-length strings padded with zero bytes
    const str = (at: number) => {
      const len = b.readUInt32LE(at);
      return { text: b.subarray(at + 4, at + 4 + len).toString("utf8").replace(/\0/g, "").trim(), next: at + 4 + len };
    };
    const name = str(65);
    const symbol = str(name.next);
    return { name: name.text || null, symbol: symbol.text || null };
  });

// One JSON-RPC call through the same retrying node; an RPC error is "couldn't check", so it throws.
async function rpc<T>(env: Env, method: string, params: unknown[]): Promise<T> {
  const res = await rpcPost(env, JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
  if (res.status !== 200) throw new UpstreamError(res.status, `Solana RPC ${res.status}`);
  const body: any = JSON.parse(res.text);
  if (body.error) throw new UpstreamError(502, `Solana RPC error ${body.error.code ?? ""}`);
  return body.result as T;
}

type Raw = { data: Uint8Array; owner: string } | null;

export async function accounts(env: Env, keys: PublicKey[]): Promise<Raw[]> {
  const out: Raw[] = [];
  // getMultipleAccounts takes at most 100 addresses a call; a proposal can name more receiving accounts than that.
  for (let i = 0; i < keys.length; i += 100) {
    const r = await rpc<{ value: ({ data: [string, string]; owner: string } | null)[] }>(env, "getMultipleAccounts", [
      keys.slice(i, i + 100).map((k) => k.toBase58()),
      { encoding: "base64", commitment: "confirmed" },
    ]);
    out.push(...r.value.map((a) => (a ? { data: Uint8Array.from(Buffer.from(a.data[0], "base64")), owner: a.owner } : null)));
  }
  return out;
}

async function blockhash(env: Env) {
  const r = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(env, "getLatestBlockhash", [{ commitment: "confirmed" }]);
  return r.value;
}

const num = (s: unknown): number | null => (s == null || s === "" || !Number.isFinite(Number(s)) ? null : Number(s));
const settled = <T>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);

async function desk(env: Env, mint: string, fresh = false) {
  const pro = env.CG_PLAN === "pro";
  const [infoR, tokenR, poolsR, chainR, holdersR] = await Promise.allSettled([
    cg<any>(env, `/onchain/networks/solana/tokens/${mint}/info`),
    cg<any>(env, `/onchain/networks/solana/tokens/${mint}`),
    cg<{ data: RawPool[] }>(env, `/onchain/networks/solana/tokens/${mint}/pools?page=1`),
    readMint(env, mint, fresh ? 0 : undefined), // fresh: right after a team action changed the switches
    // Analyst plan only; Solana answers up to 40, and 20 is plenty for a phone screen.
    pro ? cg<unknown>(env, `/onchain/networks/solana/tokens/${mint}/top_holders?holders=20`) : Promise.resolve(null),
  ]);
  const info = settled(infoR)?.data?.attributes;
  const token = settled(tokenR)?.data?.attributes;
  const chain = settled(chainR);
  if (!info && !token && !chain) {
    const notFound = [infoR, tokenR].every((r) => r.status === "rejected" && r.reason instanceof UpstreamError && r.reason.status === 404);
    // The chain answered and it isn't a mint: say that, rather than blame CoinGecko for not knowing it.
    if (notFound && chainR.status === "fulfilled") throw new InputError(`That address isn’t a token on ${onDevnet(env) ? "devnet" : "mainnet"}. Check it’s the token’s mint address, not a wallet or a pool, and the network in Settings.`);
    throw new UpstreamError(notFound ? 404 : 502, "no source answered");
  }
  const plausible = poolsR.status === "fulfilled" ? plausiblePools(normalizePools(poolsR.value.data, mint), num(token?.total_reserve_in_usd)) : null;
  const pools = plausible?.pools ?? null;
  const own = !info && !token && chain?.program === "spl-token" ? await metaplexName(env, mint).catch(() => null) : null;
  const notChecked: string[] = [];
  if (!pools) notChecked.push("its trading pools");
  if (plausible?.dropped) notChecked.push(`${plausible.dropped} pool${plausible.dropped > 1 ? "s" : ""} claiming more money than the token has in all its pools (left out)`);
  if (!chain) notChecked.push("the mint's switches on chain");
  if (!info) notChecked.push("holders and creator");
  else if (!info.holders?.distribution_percentage) notChecked.push("holder concentration (CoinGecko has none yet)");
  const topHolders = pro ? normalizeHolders(settled(holdersR)) : null;
  notChecked.push(!pro ? (onDevnet(env) ? "named top holders (devnet has no market data)" : "named top holders (not in our CoinGecko plan yet)") : topHolders ? "" : "named top holders");

  return {
    token: {
      mint,
      name: info?.name ?? token?.name ?? chain?.name ?? own?.name ?? "Unknown",
      symbol: info?.symbol ?? token?.symbol ?? chain?.symbol ?? own?.symbol ?? "",
      image: info?.image?.small ?? info?.image_url ?? null,
      coingeckoId: info?.coingecko_coin_id ?? null,
      priceUsd: num(token?.price_usd),
      marketCapUsd: num(token?.market_cap_usd) ?? num(token?.fdv_usd),
      marketCapIsFdv: num(token?.market_cap_usd) == null && num(token?.fdv_usd) != null,
      liquidityUsd: num(token?.total_reserve_in_usd),
      volume24hUsd: num(token?.volume_usd?.h24),
      holders: info ? { count: num(info.holders?.count), top10Pct: num(info.holders?.distribution_percentage?.top_10) } : null,
    },
    chain,
    // Wallets that count as "the team" for team mode: they can act on the mint, or CoinGecko names them as creator.
    team: [chain?.mintAuthority, chain?.freezeAuthority, info?.developer_address].filter((a): a is string => !!a),
    pools,
    gaps: pools ? priceGaps(pools) : null,
    topHolders,
    notChecked: notChecked.filter(Boolean),
    at: new Date().toISOString(),
  };
}

async function flow(env: Env, mint: string, pools: string[]) {
  const results = await Promise.allSettled(pools.map((p) => cg<{ data: RawTrade[] }>(env, `/onchain/networks/solana/pools/${p}/trades`)));
  const trades = results.flatMap((r, i) => (r.status === "fulfilled" ? normalizeTrades(r.value.data, mint, pools[i]) : []));
  const failed = pools.filter((_, i) => results[i].status === "rejected");
  if (failed.length === pools.length) throw new UpstreamError(502, "no trades answered");
  return { ...walletFlow(trades), failedPools: failed, at: new Date().toISOString() };
}

// One candle per 15 min, 1 h or 4 h: about a hundred and fifty points, enough for a phone-wide line.
const CHART_RANGES = { "1d": "minute?aggregate=15&limit=96", "7d": "hour?aggregate=1&limit=168", "30d": "hour?aggregate=4&limit=180" };
const CHART_SECONDS = { "1d": 86_400, "7d": 604_800, "30d": 2_592_000 };
type ChartRange = keyof typeof CHART_RANGES;
const isChartRange = (s: string | null): s is ChartRange => !!s && Object.hasOwn(CHART_RANGES, s);

async function chart(env: Env, mint: string, pool: string, range: ChartRange) {
  if (onDevnet(env)) return { points: [], note: "Devnet has no market, so there's no price chart." };
  // token= picks our token's side of the pool, so a token quoted against SOL isn't charted as SOL's price.
  const raw = await cg<{ data: { attributes: { ohlcv_list: number[][] } } }>(
    env,
    `/onchain/networks/solana/pools/${pool}/ohlcv/${CHART_RANGES[range]}&token=${mint}&currency=usd&include_empty_intervals=true`,
  ).catch((e) => {
    // 400, 404 or 422 means this isn't a pool of this token, which waiting won't fix. A 401/403 is our key or plan:
    // busy, and logged, rather than blamed on the user's pool.
    if (e instanceof UpstreamError && (e.status === 400 || e.status === 404 || e.status === 422))
      throw new InputError("CoinGecko has no chart for that token in that pool. Give one of the token's pools.");
    throw e;
  });
  // CoinGecko's candles end at the pool's last trade, not now: a pool idle for a year would chart that year as today.
  const since = Date.now() / 1000 - CHART_SECONDS[range];
  const points = (raw.data?.attributes?.ohlcv_list ?? [])
    .filter((c) => c.length >= 6 && c.every(Number.isFinite) && c[0] >= since)
    .map(([t, , high, low, close, volume]) => ({ t, high, low, close, volume }))
    .sort((a, b) => a.t - b.t);
  return { points, at: new Date().toISOString() };
}

type Quote = { out: string } | { status: "no route" | "failed" };

export function jup(env: Env, path: string, init: RequestInit = {}) {
  const signal = AbortSignal.timeout(UPSTREAM_MS);
  if (!env.JUP_API_KEY) return fetch(`${env.JUP_API}${path}`, { ...init, signal });
  return fetch(`https://api.jup.ag/swap/v1${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), "x-api-key": env.JUP_API_KEY }, signal });
}

// Raw units worth `usd` at `price`, or null when no quote can carry it: under one unit, past u64, or not a number.
const unitsFor = (usd: number, price: number, decimals: number) => {
  const n = Math.floor((usd / price) * 10 ** decimals);
  return n >= 1 && n < 2 ** 64 ? BigInt(n) : null;
};

// Only a 400 means Jupiter found no route; a 429, a 5xx, a network error or an amount no quote can carry means we
// don't know.
async function jupQuote(env: Env, input: string, output: string, amount: bigint | null): Promise<Quote> {
  if (amount == null) return { status: "failed" };
  try {
    const res = await jup(env, `/quote?inputMint=${input}&outputMint=${output}&amount=${amount}&slippageBps=100`);
    if (res.status === 400) return { status: "no route" };
    const out = res.ok ? ((await res.json()) as { outAmount?: string }).outAmount : undefined;
    // Nothing out (an amount under one unit of the other side, say) can't be measured against: unknown.
    return out && out !== "0" ? { out } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

async function depth(env: Env, mint: string) {
  if (mint === USDC) return { points: [], note: "USDC is the yardstick, so its depth isn't measured." };
  if (onDevnet(env)) return { points: [], note: "Devnet has no market, so trade costs can't be quoted." };
  const [token, chain] = await Promise.all([cg<any>(env, `/onchain/networks/solana/tokens/${mint}`), readMint(env, mint)]);
  const price = num(token?.data?.attributes?.price_usd);
  if (!price || !chain) throw new UpstreamError(502, "no price or decimals");
  const hit = memo.get(`depth:${mint}`);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;

  const sellIn = (usd: number) => unitsFor(usd, price, chain.decimals);
  const buyIn = (usd: number) => BigInt(usd * 1e6);
  const point = (sizeUsd: number, side: "sell" | "buy", q: Quote, ref: Quote): DepthPoint =>
    "out" in q && "out" in ref
      ? { sizeUsd, side, costPct: depthCost(sizeUsd, q.out, DEPTH_REF_USD, ref.out), status: "ok" }
      : { sizeUsd, side, costPct: null, status: "out" in ref ? (q as { status: DepthPoint["status"] }).status : (ref as { status: DepthPoint["status"] }).status };
  // Sequential on purpose: the keyless Jupiter API allows about one request a second.
  const sellRef = await jupQuote(env, mint, USDC, sellIn(DEPTH_REF_USD));
  const buyRef = await jupQuote(env, USDC, mint, buyIn(DEPTH_REF_USD));
  const points: DepthPoint[] = [];
  for (const sizeUsd of DEPTH_SIZES_USD) {
    points.push(point(sizeUsd, "sell", "out" in sellRef ? await jupQuote(env, mint, USDC, sellIn(sizeUsd)) : sellRef, sellRef));
    points.push(point(sizeUsd, "buy", "out" in buyRef ? await jupQuote(env, USDC, mint, buyIn(sizeUsd)) : buyRef, buyRef));
  }
  const result = { priceUsd: price, points, at: new Date().toISOString() };
  // An answer with a failed quote isn't cached, so the next pull retries it.
  if (points.every((p) => p.status !== "failed")) memo.set(`depth:${mint}`, { at: Date.now(), value: result });
  return result;
}

const SOL = "So11111111111111111111111111111111111111112";

// An unsigned SOL -> token swap for the team's own wallet; the phone signs it, we never can.
async function buyback(env: Env, mint: string, wallet: string, lamports: bigint) {
  const q = await jup(env, `/quote?inputMint=${SOL}&outputMint=${mint}&amount=${lamports}&slippageBps=100`);
  // Only a 400 means no route, as in jupQuote; a 429, a 5xx or a quote without an amount is busy.
  if (q.status === 400) throw new UpstreamError(400, "no route");
  const quote: any = q.ok ? await q.json() : null;
  if (!quote?.outAmount || quote.error) throw new UpstreamError(502, `Jupiter quote ${q.status}`);
  const s = await jup(env, "/swap", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ quoteResponse: quote, userPublicKey: wallet, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }),
  });
  const swap: any = await s.json();
  if (!s.ok || !swap.swapTransaction) throw new UpstreamError(502, "swap build failed");
  const impact = num(quote.priceImpactPct);
  return {
    transaction: swap.swapTransaction as string,
    // The app confirms against this: past it, the swap can no longer land.
    lastValidBlockHeight: String(swap.lastValidBlockHeight),
    outAmount: quote.outAmount as string,
    // Unknown stays null (the app says "price impact unknown"), never a made-up 0.
    priceImpactPct: impact == null ? null : impact * 100,
  };
}

// --- Team vaults ---

async function tokenOf(env: Env, mint: string, ttlMs = 15_000): Promise<Token> {
  const chain = await readMint(env, mint, ttlMs);
  if (!chain) throw new InputError("That address isn’t a token mint.");
  if (chain.program === "other") throw new InputError("This token isn’t on a standard token program.");
  return { mint, program: chain.program, decimals: chain.decimals, supply: BigInt(chain.supply), mintAuthority: chain.mintAuthority, freezeAuthority: chain.freezeAuthority };
}

// Squads' fee treasury, from its program config. The creation fee is 0 today; the account is still required.
const treasury = (env: Env) =>
  cached("squads:treasury", 3_600_000, async () => {
    const [cfg] = await accounts(env, [multisig.getProgramConfigPda({})[0]]);
    if (!cfg) throw new UpstreamError(502, "no Squads program config");
    return multisig.accounts.ProgramConfig.deserialize(Buffer.from(cfg.data))[0].treasury;
  });

async function readMultisig(env: Env, key: PublicKey) {
  const [acc] = await accounts(env, [key]);
  if (!acc || acc.owner !== multisig.PROGRAM_ID.toBase58()) throw new InputError("That vault doesn’t exist.");
  return decodeMultisig(acc.data);
}

// A switch held by a vault points at the vault, not at whoever made it. The vault's first transaction was
// its creation, paid by the creator: that wallet is the Squads createKey, so the vault can be found again.
const creatorOf = (env: Env, vault: string) =>
  cached(`vault-creator:${vault}`, 600_000, async () => {
    const sigs = await rpc<{ signature: string }[]>(env, "getSignaturesForAddress", [vault, { limit: 1000, commitment: "confirmed" }]);
    const first = sigs.at(-1);
    if (!first) return null;
    const tx = await rpc<any>(env, "getTransaction", [first.signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
    const payer: string | undefined = tx?.transaction?.message?.accountKeys?.[0];
    return payer && vaultOf(new PublicKey(payer)).vault.toBase58() === vault ? payer : null;
  });

// What selling a proposed move at once would cost, against a $100 reference: the same measure as the depth chart.
export async function moveImpact(env: Env, mint: string, raw: bigint, decimals: number): Promise<{ usd: number | null; costPct: number | null }> {
  const hit = memo.get(`impact:${mint}:${raw}`);
  if (hit && Date.now() - hit.at < 60_000) return hit.value as { usd: number | null; costPct: number | null };
  const token = await cg<any>(env, `/onchain/networks/solana/tokens/${mint}`).catch(() => null);
  const price = num(token?.data?.attributes?.price_usd);
  const usd = (Number(raw) / 10 ** decimals) * (price ?? NaN);
  // No price (CoinGecko failed) or a value that isn't a positive number: unknown, and not cached.
  if (price == null || !(usd > 0 && Number.isFinite(usd))) return { usd: null, costPct: null };
  const ref = await jupQuote(env, mint, USDC, unitsFor(DEPTH_REF_USD, price, decimals));
  // Several moves can add up past u64, which no quote can carry: the value still stands, the cost is unknown.
  const q = "out" in ref ? await jupQuote(env, mint, USDC, raw < 2n ** 64n ? raw : null) : ref;
  const value = { usd, costPct: "out" in q && "out" in ref ? depthCost(usd, q.out, DEPTH_REF_USD, ref.out) : null };
  // A failed quote isn't cached, so the next read retries it.
  if (!("status" in q && q.status === "failed")) memo.set(`impact:${mint}:${raw}`, { at: Date.now(), value });
  return value;
}

async function vaultLookup(env: Env, mint: string, wallet: string | null, fresh: boolean): Promise<VaultLookup> {
  const token = await tokenOf(env, mint, fresh ? 0 : 60_000);
  const info = await cg<any>(env, `/onchain/networks/solana/tokens/${mint}/info`).catch(() => null);
  const team = [token.mintAuthority, token.freezeAuthority, info?.data?.attributes?.developer_address, wallet].filter(
    (a): a is string => isAddress(a ?? null),
  );
  // Switches held by an off-curve address may sit in a vault: look up who created it.
  for (const a of [token.mintAuthority, token.freezeAuthority])
    if (a && !PublicKey.isOnCurve(new PublicKey(a))) {
      const c = await creatorOf(env, a).catch(() => null);
      if (c) team.push(c);
    }
  const checked = [...new Set(team)].filter((a) => PublicKey.isOnCurve(new PublicKey(a)));
  const candidates = checked.map((a) => ({ createdBy: a, ...vaultOf(new PublicKey(a)) }));
  const found = (await accounts(env, candidates.map((c) => c.multisigPda)))
    .map((acc, i) => (acc && acc.owner === multisig.PROGRAM_ID.toBase58() ? { ...candidates[i], ms: decodeMultisig(acc.data) } : null))
    .filter((x) => x !== null);

  const vaults: TeamVault[] = [];
  let own: TeamVault | null = null;
  for (const f of found) {
    const indexes = proposalIndexes(f.ms);
    const keys = [
      tokenAccountOf(token, f.vault),
      ...indexes.flatMap((i) => {
        const a = proposalAddresses(f.multisigPda, i);
        return [a.proposal, a.transaction];
      }),
    ];
    const accs = await accounts(env, keys);
    const holds = accs[0] ? tokenAccountAmount(accs[0]) : 0n;
    const v = readVault({
      multisigPda: f.multisigPda,
      ms: f.ms,
      createdBy: f.createdBy,
      holds,
      token,
      proposals: indexes.map((index, k) => ({ index, proposal: accs[1 + 2 * k]?.data ?? null, transaction: accs[2 + 2 * k]?.data ?? null })),
    });
    // Receiving token accounts -> the wallets that own them, so "to whom" reads as a wallet.
    const toAccounts = [...new Set(v.proposals.flatMap((p) => p.actions.map((a) => a.toAccount).filter((x): x is string => !!x)))];
    const owners = new Map<string, string>();
    (await accounts(env, toAccounts.map((a) => new PublicKey(a)))).forEach((acc, i) => {
      const owner = acc && tokenAccountOwner(acc);
      if (owner) owners.set(toAccounts[i], owner);
    });
    for (const p of v.proposals) {
      p.actions = p.actions.map(({ toAccount, ...a }) => ("to" in a && toAccount ? { ...a, to: owners.get(toAccount) ?? null } : a));
      const moving = p.actions.reduce((s, a) => s + (a.kind === "move" ? BigInt(a.amount) : 0n), 0n);
      if (moving > 0n && (p.status === "active" || p.status === "approved"))
        p.impact = await moveImpact(env, mint, moving, token.decimals).catch(() => ({ usd: null, costPct: null }));
    }
    // A creator's vault that has nothing to do with this token isn't this token's vault...
    if (holds > 0n || v.switches.mint || v.switches.freeze || v.proposals.some((p) => p.actions.some((a) => a.kind !== "other"))) vaults.push(v);
    // ...but it is still that wallet's one vault, which a lock would add to under its existing rules.
    if (wallet && f.createdBy === wallet) own = v;
  }
  return { vaults, own, checked, at: new Date().toISOString() };
}

async function vaultBuild(env: Env, mint: string, what: string, body: unknown) {
  const token = await tokenOf(env, mint);
  if (what === "lock") {
    const input = parseLock(body);
    const [acc] = await accounts(env, [vaultOf(input.creator).multisigPda]);
    const existing = acc && acc.owner === multisig.PROGRAM_ID.toBase58() ? decodeMultisig(acc.data) : null;
    const bh = await blockhash(env);
    return { ...buildLock(input, token, { existing, treasury: await treasury(env), blockhash: bh.blockhash }), lastValidBlockHeight: String(bh.lastValidBlockHeight) };
  }
  if (what === "propose") {
    const input = parsePropose(body);
    const [ms, bh] = await Promise.all([readMultisig(env, input.multisig), blockhash(env)]);
    return { ...buildPropose(input, token, { multisig: ms, blockhash: bh.blockhash }), lastValidBlockHeight: String(bh.lastValidBlockHeight) };
  }
  if (what === "vote") {
    const input = parseVote(body);
    const [ms, bh] = await Promise.all([readMultisig(env, input.multisig), blockhash(env)]);
    return { ...buildVote(input, { multisig: ms, blockhash: bh.blockhash }), lastValidBlockHeight: String(bh.lastValidBlockHeight) };
  }
  if (what === "execute") {
    const b: any = body;
    const input = { member: parseKey(b?.member, "The member"), multisig: parseKey(b?.multisig, "The vault"), index: BigInt(parseVote({ ...b, vote: "approve" }).index) };
    const [ms, bh] = await Promise.all([readMultisig(env, input.multisig), blockhash(env)]);
    const read = async (key: PublicKey) => {
      const [a] = await accounts(env, [key]);
      return a ? { data: Buffer.from(a.data), owner: new PublicKey(a.owner), lamports: 0, executable: false } : null;
    };
    return { ...(await buildExecute(input, { multisig: ms, blockhash: bh.blockhash, read })), lastValidBlockHeight: String(bh.lastValidBlockHeight) };
  }
  throw new InputError("Unknown vault action.");
}

// --- Locks and vesting (Streamflow, Jupiter Lock) ---

// Searching a program's accounts by mint is an "indexed" call the free PublicNode refuses; Solana's own public
// node answers it, and so does a keyed RPC set as SOLANA_RPC_URL.
const MAX_LOCK_ANSWER = 1_500_000; // characters of JSON: past this a token has too many locks to total here

async function searchLocks(
  env: Env,
  name: Lock["source"],
  program: string,
  filters: unknown[],
  slice: { offset: number; length: number },
  decode: (address: string, slice: Uint8Array) => Lock,
): Promise<{ source: SourceStatus; locks: Lock[] }> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "getProgramAccounts",
    params: [program, { encoding: "base64", commitment: "confirmed", filters, dataSlice: slice }],
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(keyedRpc(env) || (onDevnet(env) ? DEVNET_RPC : FALLBACK_RPC), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(UPSTREAM_MS),
    }).catch(() => null);
    if (!res || res.status === 429) {
      await new Promise((r) => setTimeout(r, 600));
      continue;
    }
    const text = await res.text().catch(() => null); // timed out mid-answer: this source failed, the other still counts
    if (text == null) break;
    // Counted without parsing: JUP has thousands of Jupiter locks, more than this server should read per desk.
    if (text.length > MAX_LOCK_ANSWER) return { source: { name, status: "too many", found: text.split('"pubkey"').length - 1 }, locks: [] };
    let parsed: any = null;
    try {
      if (res.ok) parsed = JSON.parse(text);
    } catch {
      // cut off or garbled: this source failed, just below
    }
    if (!parsed || parsed.error || !Array.isArray(parsed.result)) {
      // Status and RPC error code only: the RPC URL may hold a key.
      console.log("locks search failed", name, res.status, parsed?.error?.code ?? "", redact(env, text.slice(0, 80)));
      break;
    }
    const locks = parsed.result.map((a: { pubkey: string; account: { data: [string, string] } }) =>
      decode(a.pubkey, Uint8Array.from(Buffer.from(a.account.data[0], "base64"))),
    );
    return { source: { name, status: "ok", found: locks.length }, locks };
  }
  return { source: { name, status: "failed", found: 0 }, locks: [] };
}

async function tokenLocks(env: Env, mint: string): Promise<TokenLocks & { at: string }> {
  const hit = memo.get(`locks:${mint}`);
  if (hit && Date.now() - hit.at < 300_000) return hit.value as TokenLocks & { at: string };
  const token = await tokenOf(env, mint);
  const [s, j] = await Promise.all([
    searchLocks(
      env,
      "Streamflow",
      STREAMFLOW,
      [{ memcmp: { offset: STREAMFLOW_QUERY.mintAt, bytes: mint } }, { memcmp: { offset: STREAMFLOW_QUERY.openAt, bytes: "1" } }],
      STREAMFLOW_QUERY.slice,
      decodeStreamflow,
    ),
    searchLocks(
      env,
      "Jupiter Lock",
      JUPITER_LOCK,
      [{ dataSize: JUPITER_QUERY.size }, { memcmp: { offset: 0, bytes: JUPITER_QUERY.discriminator } }, { memcmp: { offset: JUPITER_QUERY.mintAt, bytes: mint } }],
      JUPITER_QUERY.slice,
      decodeJupiter,
    ),
  ]);
  const result = { ...summarize([...s.locks, ...j.locks], [s.source, j.source], token.supply, Math.floor(Date.now() / 1000)), at: new Date().toISOString() };
  // A source that failed is retried on the next open, not remembered for five minutes.
  if (s.source.status !== "failed" && j.source.status !== "failed") memo.set(`locks:${mint}`, { at: Date.now(), value: result });
  return result;
}

// The phone's Solana calls go through here, so it only needs our one domain: some phone networks
// can't resolve public RPC hosts (seen on a real device), and a keyed RPC would stay server-side.
// Read-only methods only: the wallet itself sends transactions, so this can't relay anything.
const RPC_METHODS = new Set([
  "getAccountInfo",
  "getBalance",
  "getBlockHeight",
  "getFeeForMessage",
  "getLatestBlockhash",
  "getMinimumBalanceForRentExemption",
  "getMultipleAccounts",
  "getSignatureStatuses",
  "getSignaturesForAddress",
  "getSlot",
]);

// Characters: ten calls of 100 addresses each fit with room to spare.
const MAX_RPC_BODY = 64_000;

// A confirmation polls about twice a second (status and block height) for up to 150 s, ~120 calls a minute: this
// leaves ten times that per network address, enough for a few phones behind one router.
// shortcut: per-isolate memory, so many isolates let more through; RPC_LIMIT (Cloudflare's binding) is a second layer.
const RPC_PER_MINUTE = 1_200;
const rpcCalls = new Map<string, { from: number; n: number }>();
const rpcLimited = (ip: string) => {
  const w = rpcCalls.get(ip);
  if (w && Date.now() - w.from < 60_000) return ++w.n > RPC_PER_MINUTE;
  // shortcut: clears every address past 10,000 rather than evicting the oldest; fine at a demo's traffic.
  if (rpcCalls.size >= 10_000) rpcCalls.clear();
  rpcCalls.set(ip, { from: Date.now(), n: 1 });
  return false;
};

async function rpcProxy(req: Request, env: Env): Promise<Response> {
  if (rpcLimited(req.headers.get("cf-connecting-ip") ?? "unknown") || (await overLimit(env.RPC_LIMIT, req)))
    return json({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "Too many requests to the Token Desk RPC proxy. Wait a minute." } }, 429);
  const text = await req.text();
  if (text.length > MAX_RPC_BODY) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large for the Token Desk RPC proxy" } }, 413);
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON: refused below like an unknown method
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0 || calls.length > 10 || !calls.every((c) => c && RPC_METHODS.has(c.method))) {
    return json({ jsonrpc: "2.0", id: Array.isArray(body) ? null : (body?.id ?? null), error: { code: -32601, message: "Method not available on the Token Desk RPC proxy" } }, 400);
  }
  const res = await rpcPost(env, JSON.stringify(body));
  // A node's own error page could quote the keyed URL, so past a 200 only its status goes back.
  const out = res.status === 200 ? res.text : JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: `The Solana node answered ${res.status}. Try again.` } });
  return new Response(out, { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" } });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    // Public market data only, so any origin may read it (the web preview, the README demo).
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" },
  });

// The app names this server as its identity, and wallets check this file to know the app asking them to sign
// is really Token Desk (signed with this key), not a copy. Fake Wallet waits only 1 s for it, so it's a constant.
const ASSET_LINKS = [
  {
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: "com.tokendesk.app",
      // The key the release APKs (EAS preview builds) and the emulator dev build are signed with; checked with apksigner.
      sha256_cert_fingerprints: ["7B:4B:15:EF:19:CA:3E:B3:A8:9A:5C:06:D8:22:30:F2:50:D4:BB:34:16:11:C1:B9:A5:0A:46:F2:A0:C6:EB:5D"],
    },
  },
];

// Devnet only: a free test token for anyone, judges included, to try team vaults with their own wallet. The
// devnet copy pays for it with a throwaway devnet key; the mainnet server has no key and no such endpoint.
// shortcut: no per-wallet limit; each try costs the key about 0.03 devnet SOL. Add one if the key runs dry.
const TRY_SOL = 20_000_000; // lamports the wallet gets for fees: a lock, a proposal and a run cost about 3.4M
// shortcut: per-isolate memory, so a busy Worker with many isolates lets more through. Cloudflare's rate-limit binding
// counts only 10 s or 60 s windows (API_LIMIT covers this route per minute); an hourly cap needs a Durable Object if abused.
const tries = new Map<string, number[]>();
const TRIES_PER_HOUR = 10;
async function tryToken(req: Request, env: Env): Promise<Response> {
  if (!onDevnet(env) || !env.DEVNET_FAUCET_KEY) return json({ error: "Not found" }, 404);
  const body: any = await req.json().catch(() => null);
  if (!isAddress(body?.wallet)) return json({ error: "Give your wallet address." }, 400);
  // A program address (a vault, say) has no key to sign with, so it could never use the token.
  if (!PublicKey.isOnCurve(new PublicKey(body.wallet))) return json({ error: "That address can’t sign. Give your own wallet’s address." }, 400);
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  const recent = (tries.get(ip) ?? []).filter((t) => Date.now() - t < 3_600_000);
  if (recent.length >= TRIES_PER_HOUR)
    return json({ error: `That's ${TRIES_PER_HOUR} test tokens this hour from your network. Use one you made, or try again later.` }, 429);
  // shortcut: clears every address past 10,000 rather than evicting the oldest; fine at a demo's traffic.
  if (tries.size >= 10_000) tries.clear();
  const at = Date.now();
  tries.set(ip, [...recent, at]);
  // A failure on our side (no SOL left, a node that didn't answer) gives the try back.
  const giveBack = () => {
    const list = tries.get(ip) ?? [];
    if (list.includes(at)) list.splice(list.indexOf(at), 1);
  };
  try {
    const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(env.DEVNET_FAUCET_KEY)));
    const owner = new PublicKey(body.wallet);
    const mint = Keypair.generate();
    const [paying, has, rent, bh] = await Promise.all([
      rpc<{ value: number }>(env, "getBalance", [payer.publicKey.toBase58(), { commitment: "confirmed" }]),
      rpc<{ value: number }>(env, "getBalance", [owner.toBase58(), { commitment: "confirmed" }]),
      rpc<number>(env, "getMinimumBalanceForRentExemption", [demoTokenSize(mint.publicKey).total]),
      blockhash(env),
    ]);
    const topUp = Math.max(0, TRY_SOL - has.value);
    if (paying.value < rent + topUp + 10_000_000) {
      giveBack();
      return json({ error: "The test-token maker has run out of devnet SOL for now. Try again later." }, 503);
    }
    const instructions = [
      ...demoTokenInstructions({ payer: payer.publicKey, owner, mint: mint.publicKey, lamports: rent }),
      ...(topUp ? [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: owner, lamports: topUp })] : []),
    ];
    const tx = new VersionedTransaction(
      new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: bh.blockhash, instructions }).compileToV0Message(),
    );
    tx.sign([payer, mint]);
    const signature = await rpc<string>(env, "sendTransaction", [
      Buffer.from(tx.serialize()).toString("base64"),
      { encoding: "base64", preflightCommitment: "confirmed" },
    ]);
    // The phone waits for confirmation itself; a Worker can't hold the socket that confirming needs.
    return json({ mint: mint.publicKey.toBase58(), signature, lastValidBlockHeight: String(bh.lastValidBlockHeight), solSent: topUp / 1e9 });
  } catch (e) {
    console.log("try error", redact(env, e));
    giveBack();
    return json({ error: "Couldn't make a test token right now. Try again in a minute." }, 502);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // A browser's preflight: answered here, so it never runs a handler and its upstream calls.
    if (req.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" },
      });
    if (url.pathname === "/rpc" && req.method === "POST")
      return rpcProxy(req, env).catch((e) => {
        console.log("rpc error", redact(env, e));
        return json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "The Solana node didn't answer. Try again." } }, 502);
      });
    if (url.pathname.startsWith("/api/") && (await overLimit(env.API_LIMIT, req)))
      return json({ error: "Too many requests from your network. Wait a minute and try again." }, 429);
    if (url.pathname === "/api/try" && req.method === "POST") return tryToken(req, env);
    // Exactly "application/json": the wallets' verifier rejects any charset suffix.
    if (url.pathname === "/.well-known/assetlinks.json")
      return new Response(JSON.stringify(ASSET_LINKS), { headers: { "content-type": "application/json" } });
    const mint = url.searchParams.get("mint");
    if (!url.pathname.startsWith("/api/")) return json({ name: "Token Desk API", data: "CoinGecko API, Solana, Jupiter" });
    if (!isAddress(mint)) return json({ error: "That isn’t a Solana token address." }, 400);
    try {
      if (url.pathname === "/api/desk") return json(await desk(env, mint, url.searchParams.get("fresh") === "1"));
      if (url.pathname === "/api/locks") return json(await tokenLocks(env, mint));
      if (url.pathname === "/api/vault" && req.method === "GET")
        return json(await vaultLookup(env, mint, url.searchParams.get("wallet"), url.searchParams.get("fresh") === "1"));
      if (url.pathname.startsWith("/api/vault/") && req.method === "POST") {
        const body = await req.json().catch(() => null);
        return json(await vaultBuild(env, mint, url.pathname.slice("/api/vault/".length), body));
      }
      if (url.pathname === "/api/flow") {
        const pools = [...new Set((url.searchParams.get("pools") ?? "").split(",").filter(Boolean))]; // a pool twice would count its trades twice
        if (pools.length === 0 || pools.length > 3 || !pools.every(isAddress)) return json({ error: "Give 1 to 3 pool addresses." }, 400);
        return json(await flow(env, mint, pools));
      }
      if (url.pathname === "/api/depth") return json(await depth(env, mint));
      if (url.pathname === "/api/chart") {
        const pool = url.searchParams.get("pool");
        const range = url.searchParams.get("range");
        if (!isAddress(pool) || !isChartRange(range)) return json({ error: "Give a pool address and a range of 1d, 7d or 30d." }, 400);
        return json(await chart(env, mint, pool, range));
      }
      if (url.pathname === "/api/buyback") {
        // Jupiter quotes mainnet only: a devnet swap would be a mainnet transaction the devnet can't run.
        if (onDevnet(env)) return json({ error: "Jupiter has no devnet market, so buybacks work on mainnet only." }, 400);
        const wallet = url.searchParams.get("wallet");
        // In lamports, so a sliver of SOL that rounds to nothing is refused here, not reported as "no route".
        const lamports = Math.round(Number(url.searchParams.get("sol")) * 1e9);
        if (!isAddress(wallet) || !(lamports >= 1 && lamports <= 1000e9)) return json({ error: "Give a wallet and 0 to 1000 SOL." }, 400);
        try {
          return json(await buyback(env, mint, wallet, BigInt(lamports)));
        } catch (e) {
          if (e instanceof UpstreamError && e.status === 400) return json({ error: "Jupiter has no route to buy this token right now." }, 400);
          throw e;
        }
      }
      return json({ error: "Not found" }, 404);
    } catch (e) {
      if (e instanceof InputError) return json({ error: e.message }, 400);
      console.log("api error", redact(env, e));
      if (e instanceof UpstreamError && e.status === 404) return json({ error: "CoinGecko doesn’t know this token yet." }, 404);
      return json({ error: "The data sources are busy. Try again in a minute." }, 502);
    }
  },
} satisfies ExportedHandler<Env>;
