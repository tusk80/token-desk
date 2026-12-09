// Token Desk API: CoinGecko + Solana + Jupiter, so the app holds no keys.
//   GET /api/desk?mint=           token, authorities, every pool, price gaps
//   GET /api/flow?mint=&pools=a,b  wallet flow and wash evidence from recent trades (max 3 pools)
//   GET /api/depth?mint=          what selling/buying $1K/$10K/$50K really costs (Jupiter quotes)

import { DEPTH_REF_USD, DEPTH_SIZES_USD, depthCost, normalizePools, normalizeTrades, priceGaps, walletFlow, type DepthPoint, type RawPool, type RawTrade } from "./engine";

interface Env {
  CG_API_KEY: string;
  CG_PLAN?: string;
  SOLANA_RPC_URL?: string; // secret when keyed (Helius); unset = public node
  JUP_API: string;
}

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const isAddress = (s: string | null): s is string => !!s && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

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
  memo.set(key, { at: Date.now(), value });
  return value;
}

function cg<T>(env: Env, path: string): Promise<T> {
  const pro = env.CG_PLAN === "pro";
  return cached(path, 60_000, async () => {
    const res = await fetch(`https://${pro ? "pro-api" : "api"}.coingecko.com/api/v3${path}`, {
      headers: { [pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"]: env.CG_API_KEY, accept: "application/json" },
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
}

// A keyed RPC (Helius) can be set as the SOLANA_RPC_URL secret; the keyless public node is the fallback.
const PUBLIC_RPC = "https://solana-rpc.publicnode.com";
// A second keyless node with its own rate limit, tried when the first refuses.
const FALLBACK_RPC = "https://api.mainnet-beta.solana.com";

// Public nodes rate-limit Cloudflare's shared IPs now and then; one or two short retries clear most of it.
// shortcut: retries only paper over a shared keyless node; a Helius key in SOLANA_RPC_URL is the real fix.
async function rpcPost(env: Env, body: string): Promise<{ status: number; text: string }> {
  for (let attempt = 0; ; attempt++) {
    const url = attempt === 1 ? FALLBACK_RPC : env.SOLANA_RPC_URL || PUBLIC_RPC;
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body });
    const text = await res.text();
    // Any refusal (429, 403/413 from the fallback, a -32005 body) moves on to the next try.
    const limited = res.status !== 200 || text.includes('"code":-32005');
    if (!limited || attempt === 2) return { status: res.status, text };
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
}

async function readMint(env: Env, mint: string): Promise<MintState | null> {
  // Switches change rarely; 10 minutes keeps the shared public RPC out of most page loads.
  return cached(`mint:${mint}`, 600_000, async () => {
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
    };
  });
}

const num = (s: unknown): number | null => (s == null || s === "" || !Number.isFinite(Number(s)) ? null : Number(s));
const settled = <T>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);

async function desk(env: Env, mint: string) {
  const [infoR, tokenR, poolsR, chainR] = await Promise.allSettled([
    cg<any>(env, `/onchain/networks/solana/tokens/${mint}/info`),
    cg<any>(env, `/onchain/networks/solana/tokens/${mint}`),
    cg<{ data: RawPool[] }>(env, `/onchain/networks/solana/tokens/${mint}/pools?page=1`),
    readMint(env, mint),
  ]);
  const info = settled(infoR)?.data?.attributes;
  const token = settled(tokenR)?.data?.attributes;
  const chain = settled(chainR);
  if (!info && !token && !chain) {
    const notFound = [infoR, tokenR].every((r) => r.status === "rejected" && r.reason instanceof UpstreamError && r.reason.status === 404);
    throw new UpstreamError(notFound ? 404 : 502, "no source answered");
  }
  const pools = poolsR.status === "fulfilled" ? normalizePools(poolsR.value.data, mint) : null;
  const notChecked: string[] = [];
  if (!pools) notChecked.push("its trading pools");
  if (!chain) notChecked.push("the mint's switches on chain");
  if (!info) notChecked.push("holders and creator");
  else if (!info.holders?.distribution_percentage) notChecked.push("holder concentration (CoinGecko has none yet)");
  notChecked.push(env.CG_PLAN === "pro" ? "" : "named top holders (needs CoinGecko Analyst)");

  return {
    token: {
      mint,
      name: info?.name ?? token?.name ?? "Unknown",
      symbol: info?.symbol ?? token?.symbol ?? "",
      image: info?.image?.small ?? info?.image_url ?? null,
      coingeckoId: info?.coingecko_coin_id ?? null,
      priceUsd: num(token?.price_usd),
      marketCapUsd: num(token?.market_cap_usd) ?? num(token?.fdv_usd),
      liquidityUsd: num(token?.total_reserve_in_usd),
      volume24hUsd: num(token?.volume_usd?.h24),
      holders: info ? { count: num(info.holders?.count), top10Pct: num(info.holders?.distribution_percentage?.top_10) } : null,
    },
    chain,
    // Wallets that count as "the team" for team mode: they can act on the mint, or CoinGecko names them as creator.
    team: [chain?.mintAuthority, chain?.freezeAuthority, info?.developer_address].filter((a): a is string => !!a),
    pools,
    gaps: pools ? priceGaps(pools) : null,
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

type Quote = { out: string } | { status: "no route" | "failed" };

// Only a 400 means Jupiter found no route; a 429, a 5xx or a network error means we don't know.
async function jupQuote(env: Env, input: string, output: string, amount: bigint): Promise<Quote> {
  try {
    const res = await fetch(`${env.JUP_API}/quote?inputMint=${input}&outputMint=${output}&amount=${amount}&slippageBps=100`);
    if (res.status === 400) return { status: "no route" };
    const out = res.ok ? ((await res.json()) as { outAmount?: string }).outAmount : undefined;
    return out ? { out } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

async function depth(env: Env, mint: string) {
  if (mint === USDC) return { points: [], note: "USDC is the yardstick, so its depth isn't measured." };
  const [token, chain] = await Promise.all([cg<any>(env, `/onchain/networks/solana/tokens/${mint}`), readMint(env, mint)]);
  const price = num(token?.data?.attributes?.price_usd);
  if (!price || !chain) throw new UpstreamError(502, "no price or decimals");
  const hit = memo.get(`depth:${mint}`);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;

  const sellIn = (usd: number) => BigInt(Math.floor((usd / price) * 10 ** chain.decimals));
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
  const q = await fetch(`${env.JUP_API}/quote?inputMint=${SOL}&outputMint=${mint}&amount=${lamports}&slippageBps=100`);
  const quote: any = await q.json();
  if (!q.ok || quote.error) throw new UpstreamError(400, "no route");
  const s = await fetch(`${env.JUP_API}/swap`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ quoteResponse: quote, userPublicKey: wallet, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }),
  });
  const swap: any = await s.json();
  if (!s.ok || !swap.swapTransaction) throw new UpstreamError(502, "swap build failed");
  return {
    transaction: swap.swapTransaction as string,
    // The app confirms against this: past it, the swap can no longer land.
    lastValidBlockHeight: String(swap.lastValidBlockHeight),
    outAmount: quote.outAmount as string,
    priceImpactPct: Number(quote.priceImpactPct) * 100,
  };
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

async function rpcProxy(req: Request, env: Env): Promise<Response> {
  const body: any = await req.json().catch(() => null);
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0 || calls.length > 10 || !calls.every((c) => c && RPC_METHODS.has(c.method))) {
    return json({ jsonrpc: "2.0", id: Array.isArray(body) ? null : (body?.id ?? null), error: { code: -32601, message: "Method not available on the Token Desk RPC proxy" } }, 400);
  }
  const res = await rpcPost(env, JSON.stringify(body));
  return new Response(res.text, { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    // Public market data only, so any origin may read it (the web preview, the README demo).
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" },
  });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/rpc" && req.method === "POST") return rpcProxy(req, env);
    const mint = url.searchParams.get("mint");
    if (!url.pathname.startsWith("/api/")) return json({ name: "Token Desk API", data: "CoinGecko API, Solana, Jupiter" });
    if (!isAddress(mint)) return json({ error: "That isn't a Solana token address." }, 400);
    try {
      if (url.pathname === "/api/desk") return json(await desk(env, mint));
      if (url.pathname === "/api/flow") {
        const pools = (url.searchParams.get("pools") ?? "").split(",").filter(Boolean);
        if (pools.length === 0 || pools.length > 3 || !pools.every(isAddress)) return json({ error: "Give 1 to 3 pool addresses." }, 400);
        return json(await flow(env, mint, pools));
      }
      if (url.pathname === "/api/depth") return json(await depth(env, mint));
      if (url.pathname === "/api/buyback") {
        const wallet = url.searchParams.get("wallet");
        const sol = Number(url.searchParams.get("sol"));
        if (!isAddress(wallet) || !(sol > 0 && sol <= 1000)) return json({ error: "Give a wallet and 0 to 1000 SOL." }, 400);
        try {
          return json(await buyback(env, mint, wallet, BigInt(Math.round(sol * 1e9))));
        } catch (e) {
          if (e instanceof UpstreamError && e.status === 400) return json({ error: "Jupiter has no route to buy this token right now." }, 400);
          throw e;
        }
      }
      return json({ error: "Not found" }, 404);
    } catch (e) {
      console.log("api error", (e as Error).message);
      if (e instanceof UpstreamError && e.status === 404) return json({ error: "CoinGecko doesn't know this token." }, 404);
      return json({ error: "The data sources are busy. Try again in a minute." }, 502);
    }
  },
} satisfies ExportedHandler<Env>;
