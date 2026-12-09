// Reads a token's Streamflow and Jupiter locks from mainnet with the same decoders and summary the API uses.
// Needs an RPC that allows getProgramAccounts: SOLANA_RPC_URL, or Solana's public node (which refuses
// Cloudflare Workers, so run this from a normal machine).  node scripts/locks-live.ts <mint>
import { Connection, PublicKey } from "@solana/web3.js";
import { JUPITER_LOCK, JUPITER_QUERY, STREAMFLOW, STREAMFLOW_QUERY, decodeJupiter, decodeStreamflow, summarize, type Lock, type SourceStatus } from "../src/locks.ts";

const mint = process.argv[2];
const c = new Connection(process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com", "confirmed");
const supplyInfo = await c.getTokenSupply(new PublicKey(mint));
async function search(name: Lock["source"], program: string, filters: any[], slice: { offset: number; length: number }, decode: (a: string, s: Uint8Array) => Lock) {
  const found = await c.getProgramAccounts(new PublicKey(program), { filters, dataSlice: slice });
  return { source: { name, status: "ok", found: found.length } as SourceStatus, locks: found.map((a) => decode(a.pubkey.toBase58(), a.account.data)) };
}
const s = await search("Streamflow", STREAMFLOW, [{ memcmp: { offset: STREAMFLOW_QUERY.mintAt, bytes: mint } }, { memcmp: { offset: STREAMFLOW_QUERY.openAt, bytes: "1" } }], STREAMFLOW_QUERY.slice, decodeStreamflow);
const j = await search("Jupiter Lock", JUPITER_LOCK, [{ dataSize: JUPITER_QUERY.size }, { memcmp: { offset: 0, bytes: JUPITER_QUERY.discriminator } }, { memcmp: { offset: JUPITER_QUERY.mintAt, bytes: mint } }], JUPITER_QUERY.slice, decodeJupiter);
const r = summarize([...s.locks, ...j.locks], [s.source, j.source], BigInt(supplyInfo.value.amount), Math.floor(Date.now() / 1000));
const day = (t: number | null | undefined) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : null);
const ui = (raw: string) => (Number(raw) / 10 ** supplyInfo.value.decimals).toLocaleString("en-US", { maximumFractionDigits: 0 });
console.log({
  sources: r.sources.map((x) => `${x.name}: ${x.found}`),
  stillLocked: `${ui(r.locked)} (${r.lockedPct}% of supply) in ${r.count} locks`,
  cancelableByMaker: `${r.cancelable.count} (${ui(r.cancelable.raw)})`,
  nextUnlock: r.nextUnlock && `${day(r.nextUnlock.at)}: ${ui(r.nextUnlock.raw)}`,
  allUnlockedBy: r.neverUnlock ? `never: ${r.neverUnlock} locks never fully unlock` : day(r.allUnlockedAt),
  biggest: r.biggest.map((b) => `${b.source} ${b.kind} ${ui(b.raw)} until ${b.until >= 32_503_680_000 ? "never" : day(b.until)}${b.cancelable ? " (maker can cancel)" : ""}`),
});
