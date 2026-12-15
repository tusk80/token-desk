import { Keypair } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import jupPools from "./fixtures/jup-pools.json";

// The API end to end with every upstream stubbed. Fresh addresses in each test: the server's cache lives in the module.
const addr = () => Keypair.generate().publicKey.toBase58();
const MAINNET = { CG_API_KEY: "test-cg-key-0000", CG_PLAN: "pro", JUP_API: "https://lite-api.jup.ag/swap/v1" };
const DEVNET = { ...MAINNET, CLUSTER: "devnet" };
const call = (path: string, env: Record<string, string> = MAINNET, init?: RequestInit) => worker.fetch(new Request(`https://x${path}`, init), env as any);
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

  it("turns CoinGecko's 4xx into a 400, but a rate limit into busy", async () => {
    stub(() => new Response("{}", { status: 404 }));
    const notOurs = await call(`/api/chart?mint=${addr()}&pool=${addr()}&range=7d`);
    expect(notOurs.status).toBe(400);
    expect(((await notOurs.json()) as any).error).toContain("no chart for that token in that pool");
    stub(() => new Response("{}", { status: 429 }));
    const busy = await call(`/api/chart?mint=${addr()}&pool=${addr()}&range=30d`);
    expect(busy.status).toBe(502);
    expect(((await busy.json()) as any).error).toContain("busy");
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
});
