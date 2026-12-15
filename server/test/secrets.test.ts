import { afterEach, describe, expect, it, vi } from "vitest";
import { jup, keyedRpc, redact } from "../src/index";

// A made-up key in the Helius shape, so the UUID scrub is tested without a real key.
const key = "12345678-aaaa-4bbb-8ccc-123456789abc";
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

  it("scrubs the devnet faucet key, even set with a trailing newline", () => {
    const faucet = JSON.stringify(Array.from({ length: 64 }, (_, i) => (i * 37) % 256)); // made up, in the key's shape
    expect(redact({ ...env(), DEVNET_FAUCET_KEY: `${faucet}\n` }, `bad key ${faucet}`)).toBe("bad key <secret>");
  });

  it("leaves a message alone when a secret is set to whitespace only", () => {
    expect(redact(env("          "), "plain message")).toBe("plain message");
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

describe("JUP_API_KEY", () => {
  afterEach(() => vi.unstubAllGlobals());
  const seen = () => {
    const f = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", f);
    return f;
  };

  it("sends the key to Jupiter's main API, keeping the request's own headers", async () => {
    const f = seen();
    await jup({ JUP_API: "https://lite-api.jup.ag/swap/v1", JUP_API_KEY: "jup-secret-key" } as any, "/swap", { method: "POST", headers: { "content-type": "application/json" } });
    expect(f).toHaveBeenCalledWith("https://api.jup.ag/swap/v1/swap", expect.objectContaining({ method: "POST", headers: { "content-type": "application/json", "x-api-key": "jup-secret-key" } }));
  });

  it("uses the keyless API without one", async () => {
    const f = seen();
    await jup({ JUP_API: "https://lite-api.jup.ag/swap/v1" } as any, "/quote?x=1");
    expect(f).toHaveBeenCalledWith("https://lite-api.jup.ag/swap/v1/quote?x=1", { signal: expect.any(AbortSignal) });
  });

  it("scrubs the key from logs", () => expect(redact({ ...env(), JUP_API_KEY: "jup-secret-key" }, "bad jup-secret-key")).toBe("bad <secret>"));
});

describe("redact takes whatever was thrown", () => {
  it("reads an Error's message and survives a non-Error", () => {
    expect(redact(env(), new Error("bad CG-secretsecret123"))).toBe("bad <secret>");
    expect(redact(env(), undefined)).toBe("undefined");
    expect(redact(env(), null)).toBe("null");
    expect(redact(env(), { code: 1 })).toBe("[object Object]");
  });
});
