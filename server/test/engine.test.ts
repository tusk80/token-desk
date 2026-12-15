import { describe, expect, it } from "vitest";
import { depthCost, normalizeHolders, normalizePools, normalizeTrades, plausiblePools, priceGaps, walletFlow, type Pool, type Trade } from "../src/engine";
import jupPools from "./fixtures/jup-pools.json";
import bonkTrades from "./fixtures/bonk-sol-trades.json";

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

describe("normalizePools (real JUP pools)", () => {
  const pools = normalizePools(jupPools.data as any, JUP);

  it("keeps every pool that contains the token, on the right side", () => {
    expect(pools.length).toBe(jupPools.data.length);
    const met = pools.find((p) => p.name.startsWith("MET / JUP"))!;
    expect(met.side).toBe("quote");
    expect(met.pair).toBe("MET");
  });

  it("reads the quote column when JUP is the quote, so all prices agree", () => {
    const raw = jupPools.data.find((p) => p.attributes.name.startsWith("MET / JUP"))!;
    const met = pools.find((p) => p.name.startsWith("MET / JUP"))!;
    expect(met.priceUsd).toBe(Number(raw.attributes.quote_token_price_usd));
    const prices = pools.filter((p) => (p.liquidityUsd ?? 0) > 20_000).map((p) => p.priceUsd!);
    expect(Math.max(...prices) / Math.min(...prices)).toBeLessThan(1.05);
  });

  it("flips buys and sells for the quote side", () => {
    const raw = jupPools.data.find((p) => p.attributes.name.startsWith("MET / JUP"))!;
    const met = pools.find((p) => p.name.startsWith("MET / JUP"))!;
    expect(met.buys1h).toBe(raw.attributes.transactions.h1.sells);
    expect(met.sells1h).toBe(raw.attributes.transactions.h1.buys);
  });
});

const pool = (name: string, priceUsd: number, liquidityUsd: number, trades1h = 5): Pool => ({
  address: name, name, dex: "x", pair: "SOL", side: "base", priceUsd, liquidityUsd,
  volume24hUsd: 1, volume1hUsd: 1, buys1h: trades1h, sells1h: 0, createdAt: null,
});

describe("priceGaps", () => {
  it("measures each live pool against the deepest one and reports only real gaps", () => {
    const g = priceGaps([pool("deep", 1.0, 1_000_000), pool("off", 1.03, 50_000), pool("close", 1.005, 50_000)]);
    expect(g.reference?.name).toBe("deep");
    expect(g.gaps.map((x) => x.name)).toEqual(["off"]);
    expect(g.gaps[0].gapPct).toBeCloseTo(3);
  });

  it("skips a pool priced at 0 instead of dividing by it", () => {
    const g = priceGaps([pool("zero", 0, 1_000_000), pool("live", 1, 50_000), pool("off", 1.03, 50_000)]);
    expect(g.reference?.name).toBe("live");
    expect(g.gaps.map((x) => [x.name, Number.isFinite(x.gapPct)])).toEqual([["off", true]]);
    expect(g.skipped).toEqual([{ name: "zero", why: "no price" }]);
  });

  it("skips quiet and tiny pools, and says why", () => {
    const g = priceGaps([pool("deep", 1, 1_000_000), pool("quiet", 2, 50_000, 0), pool("tiny", 2, 100)]);
    expect(g.gaps).toEqual([]);
    expect(g.skipped).toEqual([{ name: "quiet", why: "no trades in the last hour" }, { name: "tiny", why: "under $5K" }]);
  });
});

describe("plausiblePools", () => {
  it("leaves out pools claiming more than 2.5x the token's whole reserve, so they can't become the main pool", () => {
    // Real USDC numbers from 15 Dec: $293M in all pools, spam pools at $872M and $9.98B, the real SOL/USDC at $13.8M.
    const { pools, dropped } = plausiblePools([pool("fake", 1, 9_980_000_000), pool("MONERO", 1, 872_000_000), pool("SOL", 1, 13_800_000)], 293_000_000);
    expect(pools.map((p) => p.name)).toEqual(["SOL"]);
    expect(dropped).toBe(2);
    expect(priceGaps(pools).reference?.name).toBe("SOL");
  });

  it("keeps a token's only pool, which counts both sides at about 2x", () => {
    expect(plausiblePools([pool("only", 1, 3_000_000)], 1_500_000).dropped).toBe(0);
  });

  it("keeps a small token's lopsided pool and changes nothing without a reserve figure", () => {
    expect(plausiblePools([pool("lopsided", 1, 600_000)], 20_000).dropped).toBe(0);
    expect(plausiblePools([pool("any", 1, 9e9)], null).dropped).toBe(0);
  });
});

describe("walletFlow (real BONK trades)", () => {
  const trades = normalizeTrades(bonkTrades.data as any, BONK, "bonk-sol");
  const f = walletFlow(trades);

  it("reads every trade as a BONK buy or sell and sums them", () => {
    expect(trades.length).toBe(bonkTrades.data.length);
    const total = bonkTrades.data.reduce((s, t) => s + Number(t.attributes.volume_in_usd), 0);
    expect(f.boughtUsd + f.soldUsd).toBeCloseTo(total, 6);
  });

  it("reports the real window those trades cover", () => {
    expect(f.windows).toHaveLength(1);
    expect(f.windows[0].trades).toBe(300);
    expect(f.windows[0].from < f.windows[0].to).toBe(true);
  });

  it("ranks net sellers and net buyers", () => {
    for (const s of f.topSellers) expect(s.soldUsd).toBeGreaterThan(s.boughtUsd);
    for (const b of f.topBuyers) expect(b.boughtUsd).toBeGreaterThan(b.soldUsd);
  });
});

const t = (wallet: string, side: "buy" | "sell", usd: number, block: number, at = "2026-12-08T10:00:00Z"): Trade => ({
  pool: "p", wallet, side, usd, at, block, tx: `${wallet}${block}${side}`, anomalous: false,
});

describe("wash evidence", () => {
  it("finds wallets that bought and sold back to flat, and bots trading both ways in one block", () => {
    const f = walletFlow([
      t("washer", "buy", 1000, 1), t("washer", "sell", 990, 2), t("washer", "buy", 1000, 3), t("washer", "sell", 1005, 4),
      t("bot", "buy", 300, 7), t("bot", "sell", 301, 7),
      t("holder", "buy", 5000, 9),
    ]);
    expect(f.washEvidence.roundTrippers.map((w) => w.wallet)).toEqual(["washer", "bot"]);
    expect(f.washEvidence.sameBlockWallets).toEqual([{ wallet: "bot", blocks: 1 }]);
    expect(f.washEvidence.roundTripWallets).toBe(2);
    expect(f.washEvidence.sameBlockCount).toBe(1);
    expect(f.topBuyers[0].wallet).toBe("holder");
  });

  it("calls buying in one pool and selling in another arbitrage, not fake volume", () => {
    const at = (pool: string, side: "buy" | "sell", usd: number, block: number): Trade => ({ ...t("arb", side, usd, block), pool, tx: `${pool}${block}` });
    const f = walletFlow([at("A", "buy", 1000, 1), at("B", "sell", 1002, 1), at("A", "buy", 800, 4), at("B", "sell", 801, 4)]);
    expect(f.washEvidence.roundTrippers).toEqual([]);
    expect(f.washEvidence.sameBlockWallets).toEqual([]); // both ways in one block, but across two pools
    expect(f.washEvidence.arbitrage).toEqual({ wallets: 1, usd: 3603 });
  });

  it("flags a seller exiting in slices", () => {
    const f = walletFlow([t("whale", "sell", 1000, 1), t("whale", "sell", 1000, 5), t("whale", "sell", 1000, 9), t("small", "sell", 50, 2)]);
    expect(f.topSellers[0]).toMatchObject({ wallet: "whale", sliced: true, sells: 3 });
    expect(f.topSellers[1].sliced).toBe(false);
  });
});

describe("depthCost", () => {
  // $100 of a token fetches 99.5 USDC (the route's fee); $1,000 fetches 985 USDC.
  it("counts only the extra loss of the bigger size, not the route's base fee", () =>
    expect(depthCost(1000, "985000000", 100, "99500000")).toBeCloseTo(1.005, 3));
  it("is about zero when the pool is deep enough", () => expect(depthCost(1000, "4999000000", 100, "500000000")).toBeCloseTo(0.02, 2));
});

describe("top holders", () => {
  // CoinGecko's documented top_holders response, trimmed to the fields Token Desk reads.
  const doc = {
    data: {
      attributes: {
        holders: [
          { rank: 1, address: "u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w", label: "Wallet 1", amount: "310021323.445634", percentage: "31.0041", value: "6157733.22" },
          { rank: 2, address: "28RWPC6XPxSxUVjd27KiNRtcHVxKtd6cjms7eBcxiqdV", label: null, amount: "87536939.662678", percentage: "8.7543", value: "1738684.02" },
        ],
      },
    },
  };
  it("reads rank, address, label, share and value", () => {
    expect(normalizeHolders(doc)).toEqual([
      { rank: 1, address: "u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w", label: "Wallet 1", pct: 31.0041, valueUsd: 6157733.22 },
      { rank: 2, address: "28RWPC6XPxSxUVjd27KiNRtcHVxKtd6cjms7eBcxiqdV", label: null, pct: 8.7543, valueUsd: 1738684.02 },
    ]);
  });
  it("says couldn't-check (null), not an empty list, when the answer isn't a holder list", () => {
    expect(normalizeHolders(null)).toBeNull();
    expect(normalizeHolders({ error: "not on this plan" })).toBeNull();
  });
});
