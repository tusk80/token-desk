// End-to-end check of the vault builders against the real Squads v4 program, in a local Solana VM.
// No network for the transactions and no SOL: throwaway keys in LiteSVM. Run on Linux or macOS (LiteSVM has
// no Windows build), from server/:  npm i --no-save litesvm && node scripts/vault-e2e.ts
// The first run saves the deployed Squads program and its config from mainnet into scripts/.squads/.
import assert from "node:assert/strict";
import fs from "node:fs";
import * as multisig from "@sqds/multisig";
import {
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMintToCheckedInstruction,
  getAssociatedTokenAddressSync,
  unpackAccount,
  unpackMint,
} from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { getTransactionDecoder } from "@solana/kit";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { DEMO, demoTokenInstructions, demoTokenSize } from "./demo-token.ts";
import {
  InputError,
  buildExecute,
  buildLock,
  buildPropose,
  buildVote,
  decodeMultisig,
  proposalAddresses,
  proposalIndexes,
  readVault,
  vaultOf,
  type Token,
} from "../src/vault.ts";

const DIR = new URL("./.squads/", import.meta.url);
const NOTICE = 86_400;
const DECIMALS = 6;
const units = (n: number) => BigInt(n) * 10n ** BigInt(DECIMALS);

// --- The real program, saved once from mainnet ---
if (!fs.existsSync(new URL("squads.so", DIR))) {
  fs.mkdirSync(DIR, { recursive: true });
  const c = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
  const prog = await c.getAccountInfo(multisig.PROGRAM_ID);
  const pd = await c.getAccountInfo(new PublicKey(prog!.data.subarray(4, 36)));
  fs.writeFileSync(new URL("squads.so", DIR), pd!.data.subarray(45));
  const [cfgPda] = multisig.getProgramConfigPda({});
  const cfg = await c.getAccountInfo(cfgPda);
  fs.writeFileSync(new URL("config.json", DIR), JSON.stringify({ address: cfgPda.toBase58(), owner: cfg!.owner.toBase58(), lamports: cfg!.lamports, data: cfg!.data.toString("base64") }));
}
const svm = new LiteSVM();
svm.addProgram(multisig.PROGRAM_ID.toBase58() as any, fs.readFileSync(new URL("squads.so", DIR)));
const cfg = JSON.parse(fs.readFileSync(new URL("config.json", DIR), "utf8"));
const cfgData = Buffer.from(cfg.data, "base64");
svm.setAccount({ address: cfg.address, data: cfgData, executable: false, lamports: BigInt(cfg.lamports), programAddress: cfg.owner, space: BigInt(cfgData.length) } as any);
const treasury = multisig.accounts.ProgramConfig.deserialize(cfgData)[0].treasury;

const info = (pk: PublicKey) => {
  const a = svm.getAccount(pk.toBase58() as any);
  return a.exists ? { data: Buffer.from(a.data), owner: new PublicKey(a.programAddress), lamports: Number(a.lamports), executable: a.executable } : null;
};
const read = async (pk: PublicKey) => info(pk);

function send(label: string, base64OrTx: string | VersionedTransaction, signers: Keypair[], expectError?: RegExp) {
  const tx = typeof base64OrTx === "string" ? VersionedTransaction.deserialize(Buffer.from(base64OrTx, "base64")) : base64OrTx;
  tx.sign(signers);
  const res = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()) as any);
  svm.expireBlockhash();
  const failed = res instanceof FailedTransactionMetadata;
  const logs = (failed ? res.meta() : res).logs().join("\n");
  if (expectError) {
    assert.ok(failed, `${label}: expected a refusal`);
    assert.match(logs, expectError, `${label}: refused for another reason\n${logs}`);
    console.log(`  refused as expected: ${label} (${logs.match(expectError)![0]})`);
  } else {
    assert.ok(!failed, `${label} failed:\n${logs}`);
    console.log(`  ok: ${label}`);
  }
}
const blockhash = () => svm.latestBlockhash() as string;
const balance = (owner: PublicKey) => {
  const a = getAssociatedTokenAddressSync(mint, owner, true);
  const i = info(a);
  return i ? unpackAccount(a, i).amount : 0n;
};
const warp = (sec: number) => {
  const c = svm.getClock();
  c.unixTimestamp = c.unixTimestamp + BigInt(sec);
  svm.setClock(c);
};

// --- Three team phones and a token phone A controls ---
const [A, B, C, buyer] = [Keypair.generate(), Keypair.generate(), Keypair.generate(), Keypair.generate()];
for (const k of [A, B, C]) svm.airdrop(k.publicKey.toBase58() as any, 10_000_000_000n as any);
svm.airdrop(treasury.toBase58() as any, 1_000_000_000n as any);
const mintKp = Keypair.generate();
const mint = mintKp.publicKey;
{
  const ataA = getAssociatedTokenAddressSync(mint, A.publicKey);
  const msg = new TransactionMessage({
    payerKey: A.publicKey,
    recentBlockhash: blockhash(),
    instructions: [
      SystemProgram.createAccount({ fromPubkey: A.publicKey, newAccountPubkey: mint, space: MINT_SIZE, lamports: Number(svm.minimumBalanceForRentExemption(BigInt(MINT_SIZE))), programId: TOKEN_PROGRAM_ID }),
      createInitializeMint2Instruction(mint, DECIMALS, A.publicKey, A.publicKey),
      createAssociatedTokenAccountIdempotentInstruction(A.publicKey, ataA, A.publicKey, mint),
      createMintToCheckedInstruction(mint, ataA, A.publicKey, units(1_000_000), DECIMALS),
    ],
  }).compileToV0Message();
  console.log("Setup");
  send("a token with 1,000,000 supply, switches on phone A", new VersionedTransaction(msg), [A, mintKp]);
}
const token = (): Token => {
  const m = unpackMint(mint, info(mint)!);
  return { mint: mint.toBase58(), program: "spl-token", decimals: DECIMALS, supply: m.supply, mintAuthority: m.mintAuthority?.toBase58() ?? null, freezeAuthority: m.freezeAuthority?.toBase58() ?? null };
};
const { multisigPda, vault } = vaultOf(A.publicKey);
const ms = () => decodeMultisig(info(multisigPda)!.data);
const holderView = () => {
  const m = ms();
  const indexes = proposalIndexes(m);
  return readVault({
    multisigPda,
    ms: m,
    createdBy: A.publicKey.toBase58(),
    holds: balance(vault),
    token: token(),
    proposals: indexes.map((index) => {
      const a = proposalAddresses(multisigPda, index);
      return { index, proposal: info(a.proposal)?.data ?? null, transaction: info(a.transaction)?.data ?? null };
    }),
  });
};

console.log("1. Lock: one transaction, one signature");
const rules = { members: [A.publicKey, B.publicKey, C.publicKey], threshold: 2, noticeSec: NOTICE };
const lock = buildLock({ creator: A.publicKey, rules, amount: units(400_000), switches: { mint: true, freeze: true } }, token(), {
  existing: null,
  treasury,
  blockhash: blockhash(),
});
assert.equal(VersionedTransaction.deserialize(Buffer.from(lock.transaction, "base64")).message.header.numRequiredSignatures, 1);
send("create the 2-of-3 vault, lock 400,000 and both switches", lock.transaction, [A]);
let view = holderView();
assert.equal(view.holds, units(400_000).toString());
assert.equal(view.sharePct, 40);
assert.deepEqual(view.switches, { mint: true, freeze: true });
assert.equal(view.noticeSec, NOTICE);
assert.equal(view.rulesKey, null, "nobody can change the rules alone");
console.log(`  holder sees: ${view.sharePct}% of supply locked, ${view.threshold} of ${view.members.length}, ${view.noticeSec / 3600} h notice, both switches`);
assert.throws(
  () =>
    buildLock(
      { creator: A.publicKey, rules: { members: [A.publicKey], threshold: 1, noticeSec: 0 }, amount: units(1), switches: { mint: false, freeze: false } },
      token(),
      { existing: ms(), treasury, blockhash: blockhash() },
    ),
  (e: unknown) => e instanceof InputError && /already has a vault/.test((e as Error).message),
);
console.log("  refused as expected: a lock that names other rules than the vault's");
send(
  "lock 100,000 more under the vault's own rules",
  buildLock({ creator: A.publicKey, rules: null, amount: units(100_000), switches: { mint: false, freeze: false } }, token(), {
    existing: ms(),
    treasury,
    blockhash: blockhash(),
  }).transaction,
  [A],
);
assert.equal(holderView().holds, units(500_000).toString());

console.log("2. Move 100,000 to a buyer: propose, approve, notice, execute");
const move = buildPropose({ creator: A.publicKey, multisig: multisigPda, action: { kind: "move", amount: units(100_000).toString(), to: buyer.publicKey.toBase58() } }, token(), { multisig: ms(), blockhash: blockhash() });
send("propose + approve (A)", move.transaction, [A]);
view = holderView();
assert.equal(view.proposals[0].status, "active");
assert.deepEqual(view.proposals[0].approvals, [A.publicKey.toBase58()]);
assert.equal(view.proposals[0].actions[0].kind, "move");
assert.equal((view.proposals[0].actions[0] as any).amount, units(100_000).toString());
assert.equal((view.proposals[0].actions[0] as any).toAccount, getAssociatedTokenAddressSync(mint, buyer.publicKey).toBase58());
const idx = BigInt(move.index);
const execute = async (who: Keypair, index = idx) => (await buildExecute({ member: who.publicKey, multisig: multisigPda, index }, { multisig: ms(), blockhash: blockhash(), read })).transaction;
send("execute with 1 of 2", await execute(A), [A], /InvalidProposalStatus/);
send("approve (B)", buildVote({ member: B.publicKey, multisig: multisigPda, index: idx, vote: "approve" }, { multisig: ms(), blockhash: blockhash() }).transaction, [B]);
view = holderView();
assert.equal(view.proposals[0].status, "approved");
assert.equal(view.proposals[0].readyAt! - view.proposals[0].approvedAt!, NOTICE);
send("execute right after approval", await execute(B), [B], /TimeLockNotReleased/);
warp(NOTICE - 60);
send("execute a minute early", await execute(B), [B], /TimeLockNotReleased/);
warp(61);
send("execute after the notice", await execute(B), [B]);
assert.equal(balance(buyer.publicKey), units(100_000));
assert.equal(holderView().proposals[0].status, "executed");

console.log("3. The team blocks a move: two of three reject");
const blocked = buildPropose({ creator: A.publicKey, multisig: multisigPda, action: { kind: "move", amount: units(50_000).toString(), to: A.publicKey.toBase58() } }, token(), { multisig: ms(), blockhash: blockhash() });
send("propose + approve (A)", blocked.transaction, [A]);
for (const k of [B, C])
  send(`reject (${k === B ? "B" : "C"})`, buildVote({ member: k.publicKey, multisig: multisigPda, index: BigInt(blocked.index), vote: "reject" }, { multisig: ms(), blockhash: blockhash() }).transaction, [k]);
assert.equal(holderView().proposals.find((p) => p.index === blocked.index)!.status, "rejected");
warp(NOTICE + 1);
send("execute a rejected move", await execute(A, BigInt(blocked.index)), [A], /InvalidProposalStatus/);

console.log("4. Give up the mint switch through the vault");
const giveUp = buildPropose({ creator: A.publicKey, multisig: multisigPda, action: { kind: "giveUp", which: "mint" } }, token(), { multisig: ms(), blockhash: blockhash() });
send("propose + approve (A)", giveUp.transaction, [A]);
assert.deepEqual(holderView().proposals[0].actions[0], { kind: "switch", which: "mint", to: null });
send("approve (C)", buildVote({ member: C.publicKey, multisig: multisigPda, index: BigInt(giveUp.index), vote: "approve" }, { multisig: ms(), blockhash: blockhash() }).transaction, [C]);
warp(NOTICE + 1);
send("execute", await execute(A, BigInt(giveUp.index)), [A]);
assert.equal(token().mintAuthority, null);
assert.equal(holderView().switches.mint, false);

console.log("5. A rules change made elsewhere (Squads' own app) is read, not a crash");
{
  const index = BigInt(ms().transactionIndex.toString()) + 1n;
  const msg = new TransactionMessage({
    payerKey: A.publicKey,
    recentBlockhash: blockhash(),
    instructions: [
      multisig.instructions.configTransactionCreate({
        multisigPda,
        transactionIndex: index,
        creator: A.publicKey,
        actions: [{ __kind: "SetTimeLock", newTimeLock: 0 }],
      }),
      multisig.instructions.proposalCreate({ multisigPda, transactionIndex: index, creator: A.publicKey }),
    ],
  }).compileToV0Message();
  send("propose: set the notice to 0", new VersionedTransaction(msg), [A]);
  const p = holderView().proposals.find((x) => x.index === index.toString())!;
  assert.deepEqual(p.actions, [{ kind: "rules", change: "notice", value: "0" }]);
  assert.equal(p.status, "active");
  console.log("  holder sees:", p.actions[0], p.status);
}

console.log("6. A Token-2022 token with its name on chain (the devnet demo token): lock and move");
{
  const D = Keypair.generate(); // the demo token's owner: a fresh wallet, so a fresh vault
  svm.airdrop(D.publicKey.toBase58() as any, 10_000_000_000n as any);
  const m = Keypair.generate();
  const lamports = Number(svm.minimumBalanceForRentExemption(BigInt(demoTokenSize(m.publicKey).total)));
  const create = new TransactionMessage({
    payerKey: A.publicKey,
    recentBlockhash: blockhash(),
    instructions: demoTokenInstructions({ payer: A.publicKey, owner: D.publicKey, mint: m.publicKey, lamports }),
  }).compileToV0Message();
  send("create the demo token for D", new VersionedTransaction(create), [A, m]);
  const t22 = (): Token => {
    const s = unpackMint(m.publicKey, info(m.publicKey)!, TOKEN_2022_PROGRAM_ID);
    return { mint: m.publicKey.toBase58(), program: "token-2022", decimals: DEMO.decimals, supply: s.supply, mintAuthority: s.mintAuthority?.toBase58() ?? null, freezeAuthority: s.freezeAuthority?.toBase58() ?? null };
  };
  const bal = (o: PublicKey) => {
    const a = getAssociatedTokenAddressSync(m.publicKey, o, true, TOKEN_2022_PROGRAM_ID);
    const i = info(a);
    return i ? unpackAccount(a, i, TOKEN_2022_PROGRAM_ID).amount : 0n;
  };
  assert.equal(bal(D.publicKey), DEMO.supply);
  assert.equal(t22().mintAuthority, D.publicKey.toBase58());
  assert.equal(t22().freezeAuthority, D.publicKey.toBase58());
  const v = vaultOf(D.publicKey);
  const half = DEMO.supply / 2n;
  send(
    "D locks half the supply and both switches",
    buildLock({ creator: D.publicKey, rules: { members: [D.publicKey, B.publicKey], threshold: 2, noticeSec: 300 }, amount: half, switches: { mint: true, freeze: true } }, t22(), {
      existing: null,
      treasury,
      blockhash: blockhash(),
    }).transaction,
    [D],
  );
  assert.equal(bal(v.vault), half);
  assert.equal(t22().mintAuthority, v.vault.toBase58());
  const dms = () => decodeMultisig(info(v.multisigPda)!.data);
  const p = buildPropose({ creator: D.publicKey, multisig: v.multisigPda, action: { kind: "move", amount: (half / 10n).toString(), to: buyer.publicKey.toBase58() } }, t22(), { multisig: dms(), blockhash: blockhash() });
  send("propose + approve (D)", p.transaction, [D]);
  send("approve (B)", buildVote({ member: B.publicKey, multisig: v.multisigPda, index: BigInt(p.index), vote: "approve" }, { multisig: dms(), blockhash: blockhash() }).transaction, [B]);
  const run = async () => (await buildExecute({ member: B.publicKey, multisig: v.multisigPda, index: BigInt(p.index) }, { multisig: dms(), blockhash: blockhash(), read })).transaction;
  send("execute before the 5-minute notice", await run(), [B], /TimeLockNotReleased/);
  warp(301);
  send("execute after it", await run(), [B]);
  assert.equal(bal(buyer.publicKey), half / 10n);
}

console.log("\nALL VAULT CHECKS PASSED");
