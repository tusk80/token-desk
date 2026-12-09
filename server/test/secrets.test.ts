import { describe, expect, it } from "vitest";
import { keyedRpc, redact } from "../src/index";

const key = "0f8e7d6c-1234-4abc-9def-001122334455";
const env = (rpc?: string) => ({ CG_API_KEY: "CG-secretsecret123", JUP_API: "x", SOLANA_RPC_URL: rpc }) as any;

describe("secrets stay out of logs", () => {
  it("scrubs the RPC URL, its bare key, the CoinGecko key and any URL", () => {
    const e = env(`https://mainnet.helius-rpc.com/?api-key=${key}`);
    const msg = redact(e, `Invalid URL: https://mainnet.helius-rpc.com/?api-key=${key} and ${key} and CG-secretsecret123`);
    expect(msg).not.toContain(key);
    expect(msg).not.toContain("CG-secretsecret123");
    expect(msg).not.toContain("helius");
  });

  it("scrubs a secret that was set to the bare key", () => {
    expect(redact(env(key), `Invalid URL: ${key}`)).toBe("Invalid URL: <secret>");
  });
});

describe("SOLANA_RPC_URL", () => {
  it("uses a real https URL", () => expect(keyedRpc(env(`https://mainnet.helius-rpc.com/?api-key=${key}`))).toContain("helius"));
  it("ignores a bare key or junk instead of breaking every read", () => {
    expect(keyedRpc(env(key))).toBeNull();
    expect(keyedRpc(env("http://insecure.example"))).toBeNull();
    expect(keyedRpc(env(undefined))).toBeNull();
  });
});
