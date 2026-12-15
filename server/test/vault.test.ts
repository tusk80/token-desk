import * as multisig from "@sqds/multisig";
import { ACCOUNT_SIZE, AccountType, ExtensionType, MULTISIG_SIZE, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAccountLen, getMintLen } from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { InputError, MAX_NOTICE_SEC, buildLock, describe as describeTx, parseAmount, parseLock, parsePropose, parseVote, tokenAccountAmount, tokenAccountOf, tokenAccountOwner, vaultOf, type Token } from "../src/vault";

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
    [{ creator: "z".repeat(44) }, "isn't a Solana address"], // base58 that decodes to more than 32 bytes
    [{ noticeSec: null }, "0 to 30 days"], // not quietly "no notice"
    [{ noticeSec: "" }, "0 to 30 days"],
    [{ noticeSec: undefined }, "0 to 30 days"],
    [{ threshold: true }, "Approvals needed"],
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

const token: Token = { mint: Keypair.generate().publicKey.toBase58(), program: "spl-token", decimals: 6, supply: 1_000_000n, mintAuthority: null, freezeAuthority: null };

describe("reading a token account", () => {
  it("treats anything that isn't one as holding nothing (a PDA someone sent 1 lamport to)", () => {
    const system = { data: new Uint8Array(0), owner: SystemProgram.programId.toBase58() };
    expect(tokenAccountAmount(system)).toBe(0n);
    expect(tokenAccountOwner(system)).toBeNull();
    const short = { data: new Uint8Array(64), owner: TOKEN_PROGRAM_ID.toBase58() };
    expect(tokenAccountAmount(short)).toBe(0n);
    expect(tokenAccountOwner(short)).toBeNull();
  });

  it("reads a real token account's owner and amount", () => {
    const data = new Uint8Array(165);
    data.set(new PublicKey(b).toBytes(), 32);
    new DataView(data.buffer).setBigUint64(64, 12_345n, true);
    const acc = { data, owner: TOKEN_PROGRAM_ID.toBase58() };
    expect(tokenAccountAmount(acc)).toBe(12_345n);
    expect(tokenAccountOwner(acc)).toBe(b);
  });

  // Shaped from spl-token's own sizes and account-type byte; no real accounts in the fixtures.
  const shaped = (length: number, owner: PublicKey, typeByte?: number) => {
    const data = new Uint8Array(length);
    data.set(new PublicKey(b).toBytes(), 32);
    new DataView(data.buffer).setBigUint64(64, 7n, true);
    if (typeByte != null) data[ACCOUNT_SIZE] = typeByte;
    return { data, owner: owner.toBase58() };
  };

  it("reads a Token-2022 account with extensions, but not a multisig or a mint with extensions", () => {
    const withExtension = shaped(getAccountLen([ExtensionType.ImmutableOwner]), TOKEN_2022_PROGRAM_ID, AccountType.Account);
    expect(tokenAccountAmount(withExtension)).toBe(7n);
    expect(tokenAccountOwner(withExtension)).toBe(b);
    for (const not of [
      shaped(MULTISIG_SIZE, TOKEN_PROGRAM_ID), // a classic Multisig
      shaped(MULTISIG_SIZE, TOKEN_2022_PROGRAM_ID, AccountType.Account), // a Token-2022 Multisig whose byte 165 happens to be 2
      shaped(getMintLen([ExtensionType.MetadataPointer]), TOKEN_2022_PROGRAM_ID, AccountType.Mint),
      shaped(ACCOUNT_SIZE + 5, TOKEN_PROGRAM_ID, AccountType.Account), // classic accounts are never longer
    ]) {
      expect(tokenAccountAmount(not)).toBe(0n);
      expect(tokenAccountOwner(not)).toBeNull();
    }
  });
});

describe("reading a vault transaction", () => {
  const vault = Keypair.generate().publicKey;
  const vaultAta = tokenAccountOf(token, vault);
  const elsewhere = Keypair.generate().publicKey;
  const to = Keypair.generate().publicKey;
  const keys = [TOKEN_PROGRAM_ID, vaultAta, new PublicKey(token.mint), to, vault, elsewhere];
  const ix = (data: number[], accounts: number[]) => ({ programIdIndex: 0, accountIndexes: accounts, data });
  const amount = (op: number, n: number, extra: number[] = []) => [op, n, 0, 0, 0, 0, 0, 0, 0, ...extra];
  const read = (...instructions: ReturnType<typeof ix>[]) => describeTx({ accountKeys: keys, instructions } as any, token, vault);

  it("reads the rest of a transaction when one instruction is too short", () => {
    expect(read(ix([12, 5], [1, 2, 3, 4]), ix(amount(14, 7, [6]), [2, 3, 4]))).toEqual([{ kind: "other" }, { kind: "mint", amount: "7", to: null, toAccount: to.toBase58() }]);
  });

  it("calls a TransferChecked a move only from the vault's own token account", () => {
    expect(read(ix(amount(12, 9, [6]), [1, 2, 3, 4]))).toEqual([{ kind: "move", amount: "9", to: null, toAccount: to.toBase58() }]);
    expect(read(ix(amount(12, 9, [6]), [5, 2, 3, 4]))).toEqual([{ kind: "other" }]);
  });

  it("never reads a cut-off SetAuthority as the switch given up", () => {
    expect(read(ix([6, 0], [2, 4]))).toEqual([{ kind: "other" }]);
    expect(read(ix([6, 0, 1, 1, 2], [2, 4]))).toEqual([{ kind: "other" }]);
    expect(read(ix([6, 0, 0], [2, 4]))).toEqual([{ kind: "switch", which: "mint", to: null }]);
  });
});

describe("locking into an existing vault", () => {
  const input = parseLock(lock());
  const vaultLike = (over: Record<string, unknown> = {}) =>
    ({ threshold: 2, timeLock: 86_400, configAuthority: PublicKey.default, members: [a, b, c].map((k) => ({ key: new PublicKey(k), permissions: multisig.types.Permissions.all() })), ...over }) as any;
  const build = (existing: any) => buildLock(input, token, { existing, treasury: Keypair.generate().publicKey, blockhash: Keypair.generate().publicKey.toBase58() });

  it("goes ahead under the same rules", () => expect(build(vaultLike()).transaction).toBeTruthy());

  it("refuses a vault with a key that can change its rules alone", () => {
    expect(() => build(vaultLike({ configAuthority: new PublicKey(b) }))).toThrow("a key that can change its rules alone");
  });

  it("refuses a vault where a member can't do everything", () => {
    const members = vaultLike().members.map((m: any, i: number) => (i ? m : { ...m, permissions: multisig.types.Permissions.fromPermissions([multisig.types.Permission.Vote]) }));
    expect(() => build(vaultLike({ members }))).toThrow(InputError);
  });
});
