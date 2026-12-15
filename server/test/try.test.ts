import { Keypair } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { vaultOf } from "../src/vault";

// /api/try pays for test tokens with a devnet key, so it must never answer on mainnet, even with a key set.
const faucet = Keypair.generate();
const key = JSON.stringify(Array.from(faucet.secretKey));
const DEVNET = { CLUSTER: "devnet", DEVNET_FAUCET_KEY: key };
const wallet = () => Keypair.generate().publicKey.toBase58();
// Its own network address per test: the per-address limit lives in the module.
const call = (env: Record<string, string>, body: unknown, ip = "203.0.113.1") =>
  worker.fetch(new Request("https://x/api/try", { method: "POST", body: JSON.stringify(body), headers: { "cf-connecting-ip": ip } }), env as any);

// The devnet node, answering each JSON-RPC method; `payer` is the faucet's balance in lamports.
const node = (payer: number, send: () => unknown = () => ({ result: "sig" })) => {
  const f = vi.fn(async (_: RequestInfo | URL, init?: RequestInit) => {
    const { method, params } = JSON.parse(String(init?.body));
    const answer: unknown =
      method === "getBalance"
        ? { result: { value: params[0] === faucet.publicKey.toBase58() ? payer : 0 } }
        : method === "getMinimumBalanceForRentExemption"
          ? { result: 3_000_000 }
          : method === "getLatestBlockhash"
            ? { result: { value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 } } }
            : send();
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, ...(answer as object) }));
  });
  vi.stubGlobal("fetch", f);
  return f;
};

beforeEach(() => void vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("test tokens", () => {
  it("doesn't exist on the mainnet server, even with a key", async () => {
    expect((await call({ DEVNET_FAUCET_KEY: key }, { wallet: wallet() })).status).toBe(404);
  });
  it("doesn't exist on devnet without a key", async () => {
    expect((await call({ CLUSTER: "devnet" }, { wallet: wallet() })).status).toBe(404);
  });
  it("asks for a wallet address", async () => {
    expect((await call(DEVNET, { wallet: "nope" })).status).toBe(400);
  });

  it("refuses an address that can't sign (a vault) before building anything, without using a try", async () => {
    const f = node(1e9);
    const ip = "203.0.113.2";
    for (let i = 0; i < 12; i++) {
      const res = await call(DEVNET, { wallet: vaultOf(Keypair.generate().publicKey).vault.toBase58() }, ip);
      expect(res.status).toBe(400);
      expect(((await res.json()) as any).error).toContain("can’t sign");
    }
    expect(f).not.toHaveBeenCalled();
    expect((await call(DEVNET, { wallet: wallet() }, ip)).status).toBe(200);
  });

  it("makes 10 an hour per network address, then says so with a 429", async () => {
    node(1e9);
    const ip = "203.0.113.3";
    for (let i = 0; i < 10; i++) expect((await call(DEVNET, { wallet: wallet() }, ip)).status).toBe(200);
    const res = await call(DEVNET, { wallet: wallet() }, ip);
    expect(res.status).toBe(429);
    expect(((await res.json()) as any).error).toContain("10 test tokens this hour");
    expect((await call(DEVNET, { wallet: wallet() }, "203.0.113.4")).status).toBe(200);
  });

  it("gives the try back when the faucet is out of SOL (503) or the node fails (502)", async () => {
    const ip = "203.0.113.5";
    node(0);
    for (let i = 0; i < 12; i++) expect((await call(DEVNET, { wallet: wallet() }, ip)).status).toBe(503);
    node(1e9, () => ({ error: { code: -32002, message: "preflight failed" } }));
    for (let i = 0; i < 12; i++) expect((await call(DEVNET, { wallet: wallet() }, ip)).status).toBe(502);
    node(1e9);
    for (let i = 0; i < 10; i++) expect((await call(DEVNET, { wallet: wallet() }, ip)).status).toBe(200);
    expect((await call(DEVNET, { wallet: wallet() }, ip)).status).toBe(429);
  });
});
