import { Keypair } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { accounts, moveImpact } from "../src/index";
import jupPools from "./fixtures/jup-pools.json";

// The API end to end with every upstream stubbed. Fresh addresses in each test: the server's cache lives in the module.
const addr = () => Keypair.generate().publicKey.toBase58();
const MAINNET = { CG_API_KEY: "test-cg-key-0000", CG_PLAN: "pro", JUP_API: "https://lite-api.jup.ag/swap/v1" };
const DEVNET = { ...MAINNET, CLUSTER: "devnet" };
const call = (path: string, env: Record<string, unknown> = MAINNET, init?: RequestInit) => worker.fetch(new Request(`https://x${path}`, init), env as any);
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const stub = (answer: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => answer(String(input), init));
  vi.stubGlobal("fetch", f);
  return f;
};
const mintAnswer = (decimals: number) =>
  jsonRes({ jsonrpc: "2.0", id: 1, result: { value: { owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", data: { parsed: { type: "mint", info: { decimals, supply: "1000000", mintAuthority: null, freezeAuthority: null } } } } } });

beforeEach(() => void vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("/api/chart", () => {
  const now = () => Math.floor(Date.now() / 1000);
  const candles = (list: unknown[]) => jsonRes({ data: { attributes: { ohlcv_list: list } } });

  it("asks for a pool and a range of 1d, 7d or 30d before calling CoinGecko", async () => {
    const f = stub(() => candles([]));
    for (const q of [`pool=${addr()}&range=2d`, `pool=${addr()}&range=hasOwnProperty`, `pool=${addr()}`, "range=1d", `pool=${"z".repeat(44)}&range=1d`]) {
      const res = await call(`/api/chart?mint=${addr()}&${q}`);
      expect(res.status).toBe(400);
      expect(((await res.json()) as any).error).toContain("range of 1d, 7d or 30d");
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("takes every real pool address CoinGecko gives (the stricter address check must not refuse one)", async () => {
    stub(() => candles([]));
    for (const p of jupPools.data) expect((await call(`/api/chart?mint=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN&pool=${p.attributes.address}&range=1d`)).status).toBe(200);
  });

  it("keeps only well-formed candles inside the range, oldest first", async () => {
    const t = now();
    stub(() => candles([[t - 600, 1, 2, 0.5, 1.5, 10], [t - 1200, 1, 2, 0.5, 1.2, 20], [t - 2 * 86_400, 1, 1, 1, 1, 1], [t - 300, 1, 2, 0.5], [t - 900, 1, null, 0.5, 1, 5]]));
    const res = await call(`/api/chart?mint=${addr()}&pool=${addr()}&range=1d`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).points).toEqual([
      { t: t - 1200, high: 2, low: 0.5, close: 1.2, volume: 20 },
      { t: t - 600, high: 2, low: 0.5, close: 1.5, volume: 10 },
    ]);
  });

  it("asks for our token's side of the pool, in USD, with a timeout", async () => {
    const [mint, pool] = [addr(), addr()];
    const f = stub(() => candles([]));
    await call(`/api/chart?mint=${mint}&pool=${pool}&range=7d`);
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toContain(`/pools/${pool}/ohlcv/hour?aggregate=1&limit=168&token=${mint}&currency=usd`);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("turns CoinGecko's 400, 404 and 422 into a 400, but a key, plan or rate-limit problem into busy", async () => {
    for (const status of [400, 404, 422]) {
      stub(() => new Response("{}", { status }));
      const notOurs = await call(`/api/chart?mint=${addr()}&pool=${addr()}&range=7d`);
      expect(notOurs.status).toBe(400);
      expect(((await notOurs.json()) as any).error).toContain("no chart for that token in that pool");
    }
    for (const status of [401, 403, 429, 500]) {
      stub(() => new Response("{}", { status }));
      const log = vi.mocked(console.log);
      log.mockClear();
      const busy = await call(`/api/chart?mint=${addr()}&pool=${addr()}&range=30d`);
      expect(busy.status).toBe(502);
      expect(((await busy.json()) as any).error).toContain("busy");
      expect(String(log.mock.calls[0])).toContain(`CoinGecko ${status}`);
      expect(String(log.mock.calls)).not.toContain(MAINNET.CG_API_KEY);
    }
  });

  it("answers busy when CoinGecko times out, or throws something that isn't an Error", async () => {
    stub(() => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")));
    expect((await call(`/api/chart?mint=${addr()}&pool=${addr()}&range=1d`)).status).toBe(502);
    stub(() => Promise.reject(undefined));
    expect((await call(`/api/chart?mint=${addr()}&pool=${addr()}&range=1d`)).status).toBe(502);
  });

  it("makes no call on devnet", async () => {
    const f = stub(() => candles([]));
    const res = await call(`/api/chart?mint=${addr()}&pool=${addr()}&range=1d`, DEVNET);
    expect(((await res.json()) as any).note).toContain("Devnet has no market");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("/rpc", () => {
  const getBalance = () => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [addr()] });
  const post = (body: string, env: Record<string, string> = MAINNET) => call("/rpc", env, { method: "POST", body });

  it("doesn't retry a request the node refused as bad", async () => {
    const f = stub(() => new Response('{"error":"bad request"}', { status: 400 }));
    expect((await post(getBalance())).status).toBe(400);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("retries a rate limit on the next node", async () => {
    let n = 0;
    const f = stub(() => (n++ ? jsonRes({ jsonrpc: "2.0", id: 1, result: { value: 5 } }) : new Response("", { status: 429 })));
    const res = await post(getBalance());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ jsonrpc: "2.0", id: 1, result: { value: 5 } });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("falls back to the public node when our keyed node refuses the key", async () => {
    let n = 0;
    const f = stub(() => (n++ ? jsonRes({ jsonrpc: "2.0", id: 1, result: { value: 5 } }) : new Response("", { status: 401 })));
    const res = await post(getBalance(), { ...MAINNET, SOLANA_RPC_URL: "https://mainnet.helius-rpc.com/?api-key=12345678-aaaa-4bbb-8ccc-123456789abc" });
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("passes back only the status of a node's error page, never its text", async () => {
    const key = "12345678-aaaa-4bbb-8ccc-123456789abc";
    stub(() => new Response(`Cannot POST /?api-key=${key} on mainnet.helius-rpc.com`, { status: 404 }));
    const res = await post(getBalance(), { ...MAINNET, SOLANA_RPC_URL: `https://mainnet.helius-rpc.com/?api-key=${key}` });
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toContain(key);
    expect(text).not.toContain("helius");
  });

  it("refuses an oversized body without calling the node", async () => {
    const f = stub(() => jsonRes({}));
    const big = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [Array(2000).fill(addr())] });
    expect((await post(big)).status).toBe(413);
    expect(f).not.toHaveBeenCalled();
  });

  it("retries a node that didn't answer or cut off its answer, and lets any origin read the answer", async () => {
    const cutOff = () => new Response(new ReadableStream({ start: (c) => c.error(new Error("connection reset")) }));
    const answers = [() => Promise.reject(new TypeError("fetch failed")), cutOff, () => jsonRes({ jsonrpc: "2.0", id: 1, result: { value: 5 } })];
    let n = 0;
    const f = stub(() => answers[n++]());
    const res = await post(getBalance());
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.json()).toEqual({ jsonrpc: "2.0", id: 1, result: { value: 5 } });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("answers a JSON-RPC 502 after three tries without an answer, instead of throwing", async () => {
    const f = stub(() => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")));
    const res = await post(getBalance());
    expect(res.status).toBe(502);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(((await res.json()) as any).error.code).toBe(-32603);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("allows 1,200 calls a minute per network address, then answers a JSON-RPC 429", async () => {
    const f = stub(() => jsonRes({}));
    const from = (ip: string) => call("/rpc", MAINNET, { method: "POST", body: "{}", headers: { "cf-connecting-ip": ip } });
    for (let i = 0; i < 1_200; i++) expect((await from("198.51.100.7")).status).toBe(400); // refused as no method, but counted
    const over = await from("198.51.100.7");
    expect(over.status).toBe(429);
    expect(over.headers.get("access-control-allow-origin")).toBe("*");
    expect(((await over.json()) as any).error.code).toBe(-32005);
    expect((await from("198.51.100.8")).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it("also answers a JSON-RPC 429 when Cloudflare's limiter refuses that network address, before any node is called", async () => {
    const f = stub(() => jsonRes({}));
    const keys: string[] = [];
    const RPC_LIMIT = { limit: async ({ key }: { key: string }) => (keys.push(key), { success: key !== "198.51.100.17" }) };
    const from = (ip: string) => call("/rpc", { ...MAINNET, RPC_LIMIT }, { method: "POST", body: "{}", headers: { "cf-connecting-ip": ip } });
    const over = await from("198.51.100.17");
    expect(over.status).toBe(429);
    expect(over.headers.get("access-control-allow-origin")).toBe("*");
    expect(((await over.json()) as any).error.code).toBe(-32005);
    expect((await from("198.51.100.18")).status).toBe(400); // let through, then refused as no method
    expect(keys).toEqual(["198.51.100.17", "198.51.100.18"]);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("/api rate limit", () => {
  it("answers 429 before calling CoinGecko when the limiter refuses, and lets calls through if the limiter fails", async () => {
    const f = stub(() => new Response("", { status: 500 }));
    const refuse = { limit: async () => ({ success: false }) };
    const res = await call(`/api/desk?mint=${addr()}`, { ...MAINNET, API_LIMIT: refuse }, { headers: { "cf-connecting-ip": "198.51.100.9" } });
    expect(res.status).toBe(429);
    expect(((await res.json()) as any).error).toContain("Wait a minute");
    expect(f).not.toHaveBeenCalled();
    const broken = { limit: async () => Promise.reject(new Error("limiter down")) };
    expect((await call(`/api/desk?mint=${addr()}`, { ...MAINNET, API_LIMIT: broken })).status).not.toBe(429);
    expect(f).toHaveBeenCalled();
  });
});

describe("reading many accounts", () => {
  it("asks for at most 100 addresses a call and keeps their order", async () => {
    const sizes: number[] = [];
    stub((_, init) => {
      const [keys] = JSON.parse(String(init?.body)).params;
      sizes.push(keys.length);
      return jsonRes({ jsonrpc: "2.0", id: 1, result: { value: keys.map((k: string) => ({ data: ["", "base64"], owner: k })) } });
    });
    const keys = Array.from({ length: 250 }, () => Keypair.generate().publicKey);
    const got = await accounts(MAINNET as any, keys);
    expect(sizes).toEqual([100, 100, 50]);
    expect(got.map((a) => a?.owner)).toEqual(keys.map((k) => k.toBase58()));
    expect(await accounts(MAINNET as any, [])).toEqual([]);
    expect(sizes).toHaveLength(3);
  });
});

describe("what a proposed move would cost", () => {
  const market = (price: string, quote: (url: string) => Response) =>
    stub((url) => (url.includes("coingecko") ? jsonRes({ data: { attributes: { price_usd: price } } }) : quote(url)));
  // $1 tokens with 6 decimals: the $100 reference gets 100 USDC, the move 1% less than its value.
  const fair = (url: string) => jsonRes({ outAmount: url.includes("amount=100000000&") ? "100000000" : "990000000" });

  it("doesn't remember a failed quote, so the next read retries it", async () => {
    const mint = addr();
    market("1", () => new Response("", { status: 500 }));
    expect(await moveImpact(MAINNET as any, mint, 1_000_000_000n, 6)).toEqual({ usd: 1000, costPct: null });
    market("1", fair);
    const later = await moveImpact(MAINNET as any, mint, 1_000_000_000n, 6);
    expect(later.usd).toBe(1000);
    expect(later.costPct).toBeCloseTo(1);
  });

  it("calls a price that isn't a positive number unknown, without asking Jupiter", async () => {
    for (const price of ["-1", "1e308"]) {
      const f = market(price, fair);
      expect(await moveImpact(MAINNET as any, addr(), 10n ** 30n, 6)).toEqual({ usd: null, costPct: null });
      expect(f.mock.calls.filter(([u]) => String(u).includes("jup.ag"))).toEqual([]);
    }
  });

  it("keeps the value of moves that add up past u64, but quotes no amount it can't carry", async () => {
    const f = market("1", fair);
    const r = await moveImpact(MAINNET as any, addr(), 2n ** 64n + 5n, 6);
    expect(r.usd).toBeCloseTo(Number(2n ** 64n) / 1e6);
    expect(r.costPct).toBeNull();
    expect(f.mock.calls.filter(([u]) => String(u).includes("jup.ag"))).toHaveLength(1); // the $100 reference only
  });
});

describe("requests the handlers never see", () => {
  it("answers a browser's preflight without running a handler", async () => {
    const f = stub(() => jsonRes({}));
    const res = await call(`/api/desk?mint=${addr()}`, MAINNET, { method: "OPTIONS" });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-headers")).toContain("content-type");
    expect(f).not.toHaveBeenCalled();
  });

  it("calls base58 that decodes to more than 32 bytes a bad address, not a busy source", async () => {
    const f = stub(() => jsonRes({}));
    expect((await call(`/api/desk?mint=${"z".repeat(44)}`)).status).toBe(400);
    expect((await call(`/api/vault?mint=${"2".repeat(32)}`)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("/api/flow", () => {
  it("reads a pool named twice once", async () => {
    const [mint, pool] = [addr(), addr()];
    const trade = { block_number: 1, block_timestamp: "2026-12-15T00:00:00Z", tx_hash: "h", tx_from_address: addr(), from_token_address: addr(), to_token_address: mint, volume_in_usd: "100" };
    const f = stub(() => jsonRes({ data: [{ attributes: trade }] }));
    const res = await call(`/api/flow?mint=${mint}&pools=${pool},${pool}`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).boughtUsd).toBe(100);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("/api/buyback", () => {
  it("says Jupiter has no devnet market, without calling it", async () => {
    const f = stub(() => jsonRes({}));
    const res = await call(`/api/buyback?mint=${addr()}&wallet=${addr()}&sol=1`, DEVNET);
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toContain("no devnet market");
    expect(f).not.toHaveBeenCalled();
  });

  it("refuses SOL that rounds to 0 lamports instead of calling it no route", async () => {
    const f = stub(() => jsonRes({}));
    const res = await call(`/api/buyback?mint=${addr()}&wallet=${addr()}&sol=0.0000000001`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toContain("0 to 1000 SOL");
    expect(f).not.toHaveBeenCalled();
  });

  const jupiter = (quote: () => Response) => stub((url) => (url.includes("/quote") ? quote() : jsonRes({ swapTransaction: "dHg=", lastValidBlockHeight: 7 })));
  const buy = () => call(`/api/buyback?mint=${addr()}&wallet=${addr()}&sol=1`);

  it("calls only Jupiter's 400 no route; a rate limit or an outage is busy", async () => {
    jupiter(() => jsonRes({ error: "Could not find any route" }, 400));
    const none = await buy();
    expect(none.status).toBe(400);
    expect(((await none.json()) as any).error).toContain("no route");
    for (const status of [429, 500, 503]) {
      jupiter(() => jsonRes({ error: "Too many requests" }, status));
      const busy = await buy();
      expect(busy.status).toBe(502);
      expect(((await busy.json()) as any).error).toContain("busy");
    }
  });

  it("keeps an unknown price impact null, never 0", async () => {
    for (const [given, expected] of [[undefined, null], ["", null], ["0.0123", 1.23]] as const) {
      jupiter(() => jsonRes({ outAmount: "5", ...(given === undefined ? {} : { priceImpactPct: given }) }));
      const res = await buy();
      expect(res.status).toBe(200);
      const impact = ((await res.json()) as any).priceImpactPct;
      if (expected == null) expect(impact).toBeNull();
      else expect(impact).toBeCloseTo(expected);
    }
  });
});

describe("/api/depth sizing", () => {
  const market = (price: string, decimals: number, quote: (url: string) => Response) =>
    stub((url) => (url.includes("coingecko") ? jsonRes({ data: { attributes: { price_usd: price } } }) : url.includes("jup.ag") ? quote(url) : mintAnswer(decimals)));
  const sides = async (mint: string) => {
    const res = await call(`/api/depth?mint=${mint}`);
    expect(res.status).toBe(200);
    const points: any[] = ((await res.json()) as any).points;
    return { sell: points.filter((p) => p.side === "sell"), buy: points.filter((p) => p.side === "buy"), all: points };
  };

  it.each([
    ["a $5,000 token with 0 decimals ($100 is under one unit)", "5000", 0],
    ["a price so small the amount overflows", "1e-300", 9],
  ])("calls %s unknown, not no route, and never quotes 0", async (_, price, decimals) => {
    const f = market(price, decimals, () => jsonRes({ outAmount: "1000" }));
    const { sell, buy } = await sides(addr());
    expect(sell.map((p) => p.status)).toEqual(["failed", "failed", "failed"]);
    expect(buy.map((p) => p.status)).toEqual(["ok", "ok", "ok"]);
    expect(f.mock.calls.map(([u]) => String(u)).filter((u) => u.includes("jup.ag") && u.includes("amount=0&"))).toEqual([]);
  });

  it("calls a quote of 0 out unknown, never a cost that can't be computed", async () => {
    market("1", 6, (url) => jsonRes({ outAmount: url.includes("inputMint=EPjFWdd5") ? "100000000" : "0" }));
    const { sell, all } = await sides(addr());
    expect(sell.map((p) => [p.status, p.costPct])).toEqual([["failed", null], ["failed", null], ["failed", null]]);
    expect(all.filter((p) => p.status === "ok").every((p) => Number.isFinite(p.costPct))).toBe(true);
  });
});

describe("/api/locks on devnet", () => {
  it("reads the devnet chain only, and an empty answer is ok", async () => {
    const f = stub((_, init) => (JSON.parse(String(init?.body)).method === "getAccountInfo" ? mintAnswer(6) : jsonRes({ jsonrpc: "2.0", id: 1, result: [] })));
    const res = await call(`/api/locks?mint=${addr()}`, DEVNET);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.sources.map((s: any) => [s.name, s.status, s.found])).toEqual([["Streamflow", "ok", 0], ["Jupiter Lock", "ok", 0]]);
    expect([...new Set(f.mock.calls.map(([u]) => String(u)))]).toEqual(["https://api.devnet.solana.com"]);
  });

  it("marks a source failed when its answer is cut off, and still reads the other", async () => {
    stub((_, init) => {
      const { method, params } = JSON.parse(String(init?.body));
      if (method === "getAccountInfo") return mintAnswer(6);
      return params[0] === "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m" ? new Response('{"jsonrpc":"2.0","id":1,"result":[{"pubkey":') : jsonRes({ jsonrpc: "2.0", id: 1, result: [] });
    });
    const res = await call(`/api/locks?mint=${addr()}`, DEVNET);
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).sources.map((s: any) => [s.name, s.status])).toEqual([["Streamflow", "failed"], ["Jupiter Lock", "ok"]]);
  });
});
