import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import worker from "../src/index";

// /api/try pays for test tokens with a devnet key, so it must never answer on mainnet, even with a key set.
const key = JSON.stringify(Array.from(Keypair.generate().secretKey));
const call = (env: Record<string, string>, body: unknown) =>
  worker.fetch(new Request("https://x/api/try", { method: "POST", body: JSON.stringify(body) }), env as any);

describe("test tokens", () => {
  it("doesn't exist on the mainnet server, even with a key", async () => {
    expect((await call({ DEVNET_FAUCET_KEY: key }, { wallet: Keypair.generate().publicKey.toBase58() })).status).toBe(404);
  });
  it("doesn't exist on devnet without a key", async () => {
    expect((await call({ CLUSTER: "devnet" }, { wallet: Keypair.generate().publicKey.toBase58() })).status).toBe(404);
  });
  it("asks for a wallet address", async () => {
    expect((await call({ CLUSTER: "devnet", DEVNET_FAUCET_KEY: key }, { wallet: "nope" })).status).toBe(400);
  });
});
