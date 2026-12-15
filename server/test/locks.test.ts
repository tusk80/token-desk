import { describe, expect, it } from "vitest";
import { Buffer } from "buffer";
import fixture from "./fixtures/locks-bonk.json";
import { JUPITER_QUERY, NEVER, STREAMFLOW_QUERY, decodeJupiter, decodeStreamflow, nextUnlock, summarize, unlocked, type Lock } from "../src/locks";

// Real BONK lock accounts from mainnet; Streamflow's expected values come from its own SDK decoder.
const sliceOf = (b64: string, q: { offset: number; length: number }) => Buffer.from(b64, "base64").subarray(q.offset, q.offset + q.length);

describe("Streamflow decoding matches Streamflow's SDK", () => {
  it.each(fixture.streamflow.map((s) => [s.address.slice(0, 6), s] as const))("%s", (_, s) => {
    const l = decodeStreamflow(s.address, sliceOf(s.data, STREAMFLOW_QUERY.slice));
    const e = s.expected;
    expect(l.maker).toBe(e.sender);
    expect(l.recipient).toBe(e.recipient);
    expect(l.total.toString()).toBe(e.deposited);
    expect(l.cliff).toBe(e.cliff);
    expect(l.cliffAmount.toString()).toBe(e.cliffAmount);
    expect(l.period).toBe(e.period);
    expect(l.perPeriod.toString()).toBe(e.perPeriod);
    expect(l.end).toBe(e.end);
    expect(l.cancelable).toBe(e.cancelableBySender);
    expect(l.cancelled).toBe(e.canceledAt > 0);
    expect(l.kind).toBe(e.isLock ? "lock" : "vesting");
  });
});

// A copy of a real account with one byte changed, to test a flag no fixture has set.
const withByte = (b64: string, at: number, value: number) => {
  const b = Buffer.from(b64, "base64");
  b[at] = value;
  return b.toString("base64");
};

describe("a team that locked to itself can cancel as the recipient", () => {
  it("Streamflow: cancel by recipient counts when maker and recipient are the same wallet", () => {
    const self = fixture.streamflow.find((s) => s.expected.sender === s.expected.recipient && !s.expected.cancelableBySender)!;
    expect(decodeStreamflow(self.address, sliceOf(self.data, STREAMFLOW_QUERY.slice)).cancelable).toBe(false);
    expect(decodeStreamflow(self.address, sliceOf(withByte(self.data, 458, 1), STREAMFLOW_QUERY.slice)).cancelable).toBe(true);
    // Someone else's recipient cancelling isn't the maker taking it back...
    const other = fixture.streamflow.find((s) => s.expected.sender !== s.expected.recipient)!;
    const flags = (cancelByRecipient: number, transferBySender: number) => withByte(withByte(withByte(other.data, 457, 0), 458, cancelByRecipient), 460, transferBySender);
    expect(decodeStreamflow(other.address, sliceOf(flags(1, 0), STREAMFLOW_QUERY.slice)).cancelable).toBe(false);
    // ...unless the sender may hand the stream to a new recipient: itself, which can then cancel.
    expect(decodeStreamflow(other.address, sliceOf(flags(1, 1), STREAMFLOW_QUERY.slice)).cancelable).toBe(true);
    expect(decodeStreamflow(other.address, sliceOf(flags(0, 1), STREAMFLOW_QUERY.slice)).cancelable).toBe(false);
  });

  it("Jupiter Lock: cancel mode 2 (recipient) counts when maker and recipient are the same wallet", () => {
    const decode = (j: (typeof fixture.jupiter)[number], mode: number) => decodeJupiter(j.address, sliceOf(withByte(j.data, 138, mode), JUPITER_QUERY.slice));
    const all = fixture.jupiter.map((j) => ({ j, l: decodeJupiter(j.address, sliceOf(j.data, JUPITER_QUERY.slice)) }));
    const self = all.find((x) => x.l.maker === x.l.recipient)!.j;
    const other = all.find((x) => x.l.maker !== x.l.recipient)!.j;
    expect(decode(self, 2).cancelable).toBe(true);
    expect(decode(other, 2).cancelable).toBe(false);
    expect(decode(other, 1).cancelable).toBe(true);
    expect(decode(self, 0).cancelable).toBe(false);
  });
});

describe("Jupiter Lock decoding", () => {
  it.each(fixture.jupiter.map((j) => [j.address.slice(0, 6), j] as const))("%s reads as a sane schedule for BONK", (_, j) => {
    const raw = Buffer.from(j.data, "base64");
    expect(raw.length).toBe(JUPITER_QUERY.size);
    expect(new Uint8Array(raw.subarray(JUPITER_QUERY.mintAt, JUPITER_QUERY.mintAt + 32))).toEqual(
      new Uint8Array(Buffer.from(fixture.jupiter[0].data, "base64").subarray(40, 72)),
    );
    const l = decodeJupiter(j.address, sliceOf(j.data, JUPITER_QUERY.slice));
    expect(l.total).toBeGreaterThan(0n);
    expect(l.end).toBeGreaterThanOrEqual(l.cliff);
    expect(l.cliff).toBeGreaterThan(1_600_000_000); // after 2020
    expect(l.cliff).toBeLessThan(2_500_000_000);
  });
});

const lock = (over: Partial<Lock> = {}): Lock => ({
  source: "Streamflow",
  address: "x",
  maker: "m",
  recipient: "r",
  total: 1000n,
  cliff: 100,
  cliffAmount: 400n,
  period: 10,
  perPeriod: 100n,
  end: 160,
  kind: "vesting",
  cancelable: false,
  cancelled: false,
  ...over,
});

describe("unlock schedule", () => {
  it("unlocks nothing before the cliff, the cliff amount at it, then a period at a time", () => {
    const l = lock();
    expect(unlocked(l, 99)).toBe(0n);
    expect(unlocked(l, 100)).toBe(400n);
    expect(unlocked(l, 125)).toBe(600n);
    expect(unlocked(l, 160)).toBe(1000n);
    expect(nextUnlock(l, 50)).toEqual({ at: 100, raw: 400n });
    expect(nextUnlock(l, 125)).toEqual({ at: 130, raw: 100n });
    expect(nextUnlock(l, 999)).toBeNull();
  });

  it("sums what's still locked, flags cancelable locks, and ignores cancelled ones", () => {
    const s = summarize(
      [lock(), lock({ address: "y", cancelable: true, total: 500n, cliffAmount: 500n, period: 0, perPeriod: 0n, cliff: 200, end: 200, kind: "lock" }), lock({ address: "z", cancelled: true })],
      [{ name: "Streamflow", status: "ok", found: 3 }],
      10_000n,
      125,
    );
    expect(s.locked).toBe("900"); // 400 left on the vesting + 500 on the lock
    expect(s.lockedPct).toBe(9);
    expect(s.count).toBe(2);
    expect(s.cancelable).toEqual({ count: 1, raw: "500" });
    expect(s.nextUnlock).toEqual({ at: 130, raw: "100" });
    expect(s.allUnlockedAt).toBe(200);
    expect(s.neverUnlock).toBe(0);
    expect(s.biggest[0]).toMatchObject({ address: "y", raw: "500", kind: "lock", cancelable: true });
  });

  it("calls a lock with no real end date \"never\" instead of inventing one", () => {
    const s = summarize([lock({ end: NEVER, period: 0, perPeriod: 0n, cliffAmount: 1000n, cliff: NEVER })], [], 10_000n, 125);
    expect(s.allUnlockedAt).toBeNull();
    expect(s.neverUnlock).toBe(1);
    expect(s.locked).toBe("1000");
  });

  it("with a cliff amount of 0, names the first period after the cliff, not the cliff", () => {
    const l = lock({ cliffAmount: 0n, total: 600n });
    expect(nextUnlock(l, 50)).toEqual({ at: 110, raw: 100n });
    expect(summarize([l], [], 1_000n, 50).nextUnlock).toEqual({ at: 110, raw: "100" });
    // A real BONK Jupiter vesting with a 0 cliff amount, seen before its cliff.
    const j = fixture.jupiter.find((x) => x.address.startsWith("Bo8Bia"))!;
    const real = decodeJupiter(j.address, sliceOf(j.data, JUPITER_QUERY.slice));
    expect(real.cliffAmount).toBe(0n);
    expect(nextUnlock(real, real.cliff - 100)).toEqual({ at: real.cliff + real.period, raw: real.perPeriod });
  });

  it("with nothing per period, names the end", () => {
    expect(nextUnlock(lock({ cliffAmount: 0n, perPeriod: 0n }), 50)).toEqual({ at: 160, raw: 1000n });
    expect(nextUnlock(lock({ perPeriod: 0n }), 125)).toEqual({ at: 160, raw: 600n });
  });

  it("gives no date for a lock that never unlocks", () => {
    const never = lock({ end: NEVER, period: 0, perPeriod: 0n, cliffAmount: 1000n, cliff: NEVER });
    expect(nextUnlock(never, 125)).toBeNull();
    expect(summarize([never], [], 10_000n, 125).nextUnlock).toBeNull();
  });

  it("skips dust when naming the next unlock", () => {
    const dust = lock({ address: "d", total: 2n, cliffAmount: 1n, perPeriod: 1n, period: 1, cliff: 120, end: 121 });
    const big = lock({ address: "b", total: 5000n, cliffAmount: 5000n, period: 0, perPeriod: 0n, cliff: 300, end: 300, kind: "lock" });
    expect(summarize([dust, big], [], 1_000_000n, 110).nextUnlock).toEqual({ at: 300, raw: "5000" });
  });
});
