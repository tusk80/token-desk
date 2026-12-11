// "Token Desk Demo" (TDD): a devnet Token-2022 test token whose whole supply and both switches go to one wallet,
// so anyone can try team vaults without real money. Used by the devnet server (/api/try) and the scripts.
import {
  AuthorityType,
  ExtensionType,
  LENGTH_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TYPE_SIZE,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMetadataPointerInstruction,
  createInitializeMintInstruction,
  createMintToCheckedInstruction,
  createSetAuthorityInstruction,
  getAssociatedTokenAddressSync,
  getMintLen,
} from "@solana/spl-token";
import { createInitializeInstruction, pack } from "@solana/spl-token-metadata";
import { SystemProgram, type PublicKey, type TransactionInstruction } from "@solana/web3.js";

export const DEMO = { name: "Token Desk Demo", symbol: "TDD", decimals: 6, supply: 1_000_000_000n * 10n ** 6n };

// The bytes the mint needs, and the bytes its on-chain name and symbol add once written (paid for up front).
export function demoTokenSize(mint: PublicKey) {
  const mintLen = getMintLen([ExtensionType.MetadataPointer]);
  const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack({ mint, name: DEMO.name, symbol: DEMO.symbol, uri: "", additionalMetadata: [] }).length;
  return { mintLen, total: mintLen + metadataLen };
}

// One transaction: the payer creates the token, then hands its whole supply and both switches to `owner`.
export function demoTokenInstructions(a: { payer: PublicKey; owner: PublicKey; mint: PublicKey; lamports: number }): TransactionInstruction[] {
  const p = TOKEN_2022_PROGRAM_ID;
  const ownerAta = getAssociatedTokenAddressSync(a.mint, a.owner, false, p);
  return [
    SystemProgram.createAccount({ fromPubkey: a.payer, newAccountPubkey: a.mint, space: demoTokenSize(a.mint).mintLen, lamports: a.lamports, programId: p }),
    createInitializeMetadataPointerInstruction(a.mint, a.owner, a.mint, p),
    createInitializeMintInstruction(a.mint, DEMO.decimals, a.payer, a.owner, p),
    createInitializeInstruction({ programId: p, metadata: a.mint, updateAuthority: a.owner, mint: a.mint, mintAuthority: a.payer, name: DEMO.name, symbol: DEMO.symbol, uri: "" }),
    createAssociatedTokenAccountIdempotentInstruction(a.payer, ownerAta, a.owner, a.mint, p),
    createMintToCheckedInstruction(a.mint, ownerAta, a.payer, DEMO.supply, DEMO.decimals, [], p),
    createSetAuthorityInstruction(a.mint, a.payer, AuthorityType.MintTokens, a.owner, [], p),
  ];
}
