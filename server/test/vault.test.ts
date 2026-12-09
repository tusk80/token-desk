import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { InputError, MAX_NOTICE_SEC, parseAmount, parseLock, parsePropose, parseVote, vaultOf } from "../src/vault";

const [a, b, c] = [Keypair.generate(), Keypair.generate(), Keypair.generate()].map((k) => k.publicKey.toBase58());
const lock = (over: Record<string, unknown> = {}) => ({ creator: a, members: [a, b, c], threshold: 2, noticeSec: 86_400, amount: "1000", ...over });

describe("vault input checks (the API's trust boundary)", () => {
  it("accepts a normal 2-of-3 lock", () => {
    const l = parseLock(lock({ switches: { mint: true } }));
    expect(l.rules?.threshold).toBe(2);
    expect(l.rules?.members).toHaveLength(3);
    expect(l.switches).toEqual({ mint: true, freeze: false });
  });

  it("leaves the rules out when adding to an existing vault", () => {
    expect(parseLock({ creator: a, amount: "5" }).rules).toBeNull();
  });

  it.each([
    [{ creator: "hello" }, "isn't a Solana address"],
    [{ members: [b, c] }, "creator must be one of the members"],
    [{ members: [a, a] }, "listed twice"],
    [{ members: [] }, "Give 1 to"],
    [{ threshold: 4 }, "Approvals needed must be 1 to 3"],
    [{ threshold: 1.5 }, "Approvals needed"],
    [{ noticeSec: MAX_NOTICE_SEC + 1 }, "0 to 30 days"],
    [{ noticeSec: -1 }, "0 to 30 days"],
    [{ amount: "-5" }, "whole number"],
    [{ amount: "1e9" }, "whole number"],
  ])("refuses %o", (over, message) => {
    expect(() => parseLock(lock(over))).toThrow(InputError);
    expect(() => parseLock(lock(over))).toThrow(message);
  });

  it("caps amounts at u64", () => {
    expect(parseAmount("18446744073709551615", "x")).toBe(2n ** 64n - 1n);
    expect(() => parseAmount("18446744073709551616", "x")).toThrow("too large");
  });

  it("checks proposals and votes", () => {
    const ms = vaultOf(Keypair.generate().publicKey).multisigPda.toBase58();
    expect(parsePropose({ creator: a, multisig: ms, action: { kind: "move", amount: "5", to: b } }).action).toEqual({ kind: "move", amount: "5", to: b });
    expect(() => parsePropose({ creator: a, multisig: ms, action: { kind: "move", amount: "0", to: b } })).toThrow("more than zero");
    expect(() => parsePropose({ creator: a, multisig: ms, action: { kind: "drain" } })).toThrow("Unknown action");
    expect(() => parseVote({ member: a, multisig: ms, index: "1", vote: "maybe" })).toThrow("approve or reject");
    expect(parseVote({ member: a, multisig: ms, index: "3", vote: "reject" }).index).toBe(3n);
  });
});
