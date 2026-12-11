// Makes a devnet test token that your own wallet fully controls, to try team vaults without real money.
//   node scripts/demo-token.ts                     prints a throwaway payer: send it devnet SOL (faucet.solana.com)
//   node scripts/demo-token.ts <wallet> [wallet2]  creates "Token Desk Demo" (TDD), a Token-2022 token with its name
//       on chain: the whole supply and both switches go to <wallet>; <wallet> gets 1 SOL and wallet2 0.5 SOL for fees.
// The payer key is throwaway and devnet only, kept in scripts/.demo/payer.json (git-ignored).
import fs from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, clusterApiUrl, sendAndConfirmTransaction } from "@solana/web3.js";
import { DEMO, demoTokenInstructions, demoTokenSize } from "../src/demo-token.ts";

export { DEMO, demoTokenInstructions, demoTokenSize };

async function main() {
  const conn = new Connection(process.env.DEVNET_RPC_URL || clusterApiUrl("devnet"), "confirmed");
  const file = new URL("./.demo/payer.json", import.meta.url);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(new URL("./.demo/", import.meta.url), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(Array.from(Keypair.generate().secretKey)));
  }
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
  const sol = (await conn.getBalance(payer.publicKey)) / LAMPORTS_PER_SOL;
  const [owner, second] = process.argv.slice(2).map((a) => new PublicKey(a));
  if (!owner) {
    console.log(`Devnet payer: ${payer.publicKey.toBase58()} (${sol} SOL)`);
    console.log("Send it devnet SOL at https://faucet.solana.com, then run: node scripts/demo-token.ts <your wallet> [second wallet]");
    return;
  }
  const gifts = [[owner, 1], ...(second ? [[second, 0.5]] : [])] as [PublicKey, number][];
  const needed = 0.05 + gifts.reduce((s, [, g]) => s + g, 0);
  if (sol < needed) throw new Error(`The payer has ${sol} devnet SOL; it needs about ${needed}. Send more from https://faucet.solana.com`);

  const mintKp = Keypair.generate();
  const lamports = await conn.getMinimumBalanceForRentExemption(demoTokenSize(mintKp.publicKey).total);
  const sig = await sendAndConfirmTransaction(conn, new Transaction().add(...demoTokenInstructions({ payer: payer.publicKey, owner, mint: mintKp.publicKey, lamports })), [payer, mintKp]);
  console.log(`Created ${DEMO.name} (${DEMO.symbol}): ${mintKp.publicKey.toBase58()}`);
  console.log(`  ${owner.toBase58()} holds all 1,000,000,000 and both switches. https://explorer.solana.com/tx/${sig}?cluster=devnet`);
  const fees = new Transaction().add(...gifts.map(([to, g]) => SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to, lamports: g * LAMPORTS_PER_SOL })));
  await sendAndConfirmTransaction(conn, fees, [payer]);
  for (const [to, g] of gifts) console.log(`  sent ${g} devnet SOL to ${to.toBase58()} for fees`);
}

// Runs only as a command, so the vault test can import the instructions above.
if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/demo-token.ts")) await main();
