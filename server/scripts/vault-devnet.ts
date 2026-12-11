// Runs the team-vault flow against the deployed devnet server the way the app does: the server builds each
// transaction and a team wallet signs it. Here the wallets are throwaway devnet keys (scripts/.demo/, git-ignored),
// standing in for two team phones. Run it in phases, so the holder's view can be checked in between:
//   node scripts/vault-devnet.ts setup | lock | propose | approve | run | status
// setup needs the demo payer funded (node scripts/demo-token.ts prints its address).
import fs from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, VersionedTransaction, clusterApiUrl, sendAndConfirmTransaction } from "@solana/web3.js";
import { DEMO, demoTokenInstructions, demoTokenSize } from "./demo-token.ts";

const API = process.env.API_URL || "https://token-desk-devnet.tester80.workers.dev";
const NOTICE_SEC = 300;
const conn = new Connection(process.env.DEVNET_RPC_URL || clusterApiUrl("devnet"), "confirmed");
const dir = new URL("./.demo/", import.meta.url);
fs.mkdirSync(dir, { recursive: true });
function key(name: string) {
  const f = new URL(`${name}.json`, dir);
  if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify(Array.from(Keypair.generate().secretKey)));
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8"))));
}
const [payer, phone1, phone2, buyer] = ["payer", "team-1", "team-2", "buyer"].map(key);
const stateFile = new URL("vault-devnet.json", dir);
const state: { mint?: string; multisig?: string; index?: string } = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {};
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));

async function api(path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const out: any = await res.json();
  if (!res.ok) throw new Error(`${path.split("?")[0]} ${res.status}: ${out.error}`);
  return out;
}

// Signs what the server built, as the phone's wallet would, and sends it. A program refusal is reported, not thrown.
async function sign(label: string, built: { transaction: string; lastValidBlockHeight: string }, who: Keypair) {
  const tx = VersionedTransaction.deserialize(Buffer.from(built.transaction, "base64"));
  tx.sign([who]);
  try {
    const sig = await conn.sendRawTransaction(tx.serialize());
    await conn.confirmTransaction({ signature: sig, blockhash: tx.message.recentBlockhash, lastValidBlockHeight: Number(built.lastValidBlockHeight) }, "confirmed");
    console.log(`ok: ${label}  https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    return true;
  } catch (e: any) {
    const logs = (e.logs ?? (await e.getLogs?.(conn).catch(() => [])) ?? []).join("\n");
    console.log(`refused: ${label} (${logs.match(/Error Code: \w+|custom program error: \w+/)?.[0] ?? e.message.split("\n")[0]})`);
    return false;
  }
}

async function status() {
  const v = (await api(`/api/vault?mint=${state.mint}&wallet=${phone1.publicKey.toBase58()}&fresh=1`)).vaults[0];
  if (!v) return console.log("vault: none yet");
  const now = Math.floor(Date.now() / 1000);
  console.log(`vault: ${v.sharePct}% of supply, ${v.threshold} of ${v.members.length}, ${v.noticeSec} s notice, switches ${JSON.stringify(v.switches)}`);
  for (const p of v.proposals)
    console.log(`  #${p.index} ${p.status}, approvals ${p.approvals.length}/${v.threshold}${p.readyAt ? `, can run in ${Math.max(0, p.readyAt - now)} s` : ""}: ${JSON.stringify(p.actions)}`);
  return v;
}

const phase = process.argv[2];
const mint = () => state.mint!;
if (phase === "setup") {
  await sendAndConfirmTransaction(
    conn,
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: phone1.publicKey, lamports: 0.2 * LAMPORTS_PER_SOL }),
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: phone2.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }),
    ),
    [payer],
  );
  const m = Keypair.generate();
  const lamports = await conn.getMinimumBalanceForRentExemption(demoTokenSize(m.publicKey).total);
  await sendAndConfirmTransaction(conn, new Transaction().add(...demoTokenInstructions({ payer: payer.publicKey, owner: phone1.publicKey, mint: m.publicKey, lamports })), [payer, m]);
  Object.assign(state, { mint: m.publicKey.toBase58(), multisig: undefined, index: undefined });
  save();
  console.log(`token ${state.mint}: team phone 1 ${phone1.publicKey.toBase58()} holds it all and both switches; phone 2 is ${phone2.publicKey.toBase58()}`);
} else if (phase === "lock") {
  const built = await api(`/api/vault/lock?mint=${mint()}`, {
    creator: phone1.publicKey.toBase58(),
    members: [phone1.publicKey.toBase58(), phone2.publicKey.toBase58()],
    threshold: 2,
    noticeSec: NOTICE_SEC,
    amount: ((DEMO.supply * 4n) / 10n).toString(),
    switches: { mint: true, freeze: true },
  });
  state.multisig = built.multisig;
  save();
  await sign("phone 1 locks 40% and both switches in a 2-of-2 vault", built, phone1);
  await status();
} else if (phase === "propose") {
  const built = await api(`/api/vault/propose?mint=${mint()}`, {
    creator: phone1.publicKey.toBase58(),
    multisig: state.multisig,
    action: { kind: "move", amount: (DEMO.supply / 20n).toString(), to: buyer.publicKey.toBase58() },
  });
  state.index = built.index;
  save();
  await sign("phone 1 proposes moving 5% of supply to a buyer", built, phone1);
  await status();
} else if (phase === "approve") {
  await sign("phone 2 approves", await api(`/api/vault/vote?mint=${mint()}`, { member: phone2.publicKey.toBase58(), multisig: state.multisig, index: state.index, vote: "approve" }), phone2);
  await status();
} else if (phase === "run") {
  await sign("phone 2 runs the move", await api(`/api/vault/execute?mint=${mint()}`, { member: phone2.publicKey.toBase58(), multisig: state.multisig, index: state.index }), phone2);
  await status();
} else if (phase === "status") {
  console.log(`token ${state.mint}`);
  await status();
} else console.log("phase: setup | lock | propose | approve | run | status");
