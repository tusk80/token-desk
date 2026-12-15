// Team vaults on Squads v4: the team's tokens and switches move only with M of N team phones, and only after a
// public notice period. Builds unsigned transactions for the phone to sign, and reads vaults back from public
// accounts. Pure: no network here, so the builders can be tested against the real Squads program offline.
// No local imports, so Node can load this file directly for that test.

import * as multisig from "@sqds/multisig";
import {
  AuthorityType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  createMintToCheckedInstruction,
  createSetAuthorityInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type AccountInfo,
  type AddressLookupTableAccount,
  type TransactionInstruction,
} from "@solana/web3.js";
import { Buffer } from "buffer";
import type { ProposalStatus, ProposeAction, TeamVault, VaultAction, VaultProposal } from "./vault-types";

export const MAX_MEMBERS = 10;
export const MAX_NOTICE_SEC = 30 * 86_400;
const MAX_TX_BYTES = 1232;
const U64_MAX = 2n ** 64n - 1n;

export interface Token {
  mint: string;
  program: "spl-token" | "token-2022";
  decimals: number;
  supply: bigint;
  mintAuthority: string | null;
  freezeAuthority: string | null;
}

// A bad request from the app: the API answers 400 with this message.
export class InputError extends Error {}

const tokenProgram = (t: Token) => (t.program === "token-2022" ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);
// The owner's token account for this token (owner may be a PDA, like the vault).
export const tokenAccountOf = (t: Token, owner: PublicKey) =>
  getAssociatedTokenAddressSync(new PublicKey(t.mint), owner, true, tokenProgram(t));
const ata = tokenAccountOf;

// The creator's own wallet is the Squads createKey: one signature to set up, and anyone can find the vault
// from a team wallet they already know. One vault per creator wallet; it can hold several tokens.
export function vaultOf(createKey: PublicKey) {
  const [multisigPda] = multisig.getMultisigPda({ createKey });
  const [vault] = multisig.getVaultPda({ multisigPda, index: 0 });
  return { multisigPda, vault };
}

export function parseKey(s: unknown, what: string): PublicKey {
  // The pattern first: PublicKey also takes numbers and arrays.
  if (typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) {
    try {
      return new PublicKey(s);
    } catch {
      // 44 base58 characters can decode to more than 32 bytes: still not an address
    }
  }
  throw new InputError(`${what} isn't a Solana address.`);
}

export function parseAmount(s: unknown, what: string): bigint {
  if (typeof s !== "string" || !/^\d{1,20}$/.test(s)) throw new InputError(`${what} must be a whole number of raw units.`);
  const v = BigInt(s);
  if (v > U64_MAX) throw new InputError(`${what} is too large.`);
  return v;
}

function toTx(payer: PublicKey, instructions: TransactionInstruction[], blockhash: string, tables: AddressLookupTableAccount[] = []) {
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message(tables);
  const bytes = new VersionedTransaction(message).serialize();
  if (bytes.length > MAX_TX_BYTES) throw new InputError("That doesn't fit in one Solana transaction. Try fewer members.");
  return Buffer.from(bytes).toString("base64");
}

// --- Lock: create the vault (if new) and move tokens and switches into it, in one transaction ---

export interface Rules {
  members: PublicKey[];
  threshold: number;
  noticeSec: number;
}

export interface LockInput {
  creator: PublicKey;
  rules: Rules | null; // only to create a vault; an existing one keeps its own
  amount: bigint; // raw units of the token to move into the vault now
  switches: { mint: boolean; freeze: boolean };
}

function parseRules(body: any, creator: PublicKey): Rules {
  if (!Array.isArray(body?.members) || body.members.length < 1 || body.members.length > MAX_MEMBERS)
    throw new InputError(`Give 1 to ${MAX_MEMBERS} members.`);
  const members = body.members.map((m: unknown, i: number) => parseKey(m, `Member ${i + 1}`));
  if (new Set(members.map((m: PublicKey) => m.toBase58())).size !== members.length) throw new InputError("A member is listed twice.");
  if (!members.some((m: PublicKey) => m.equals(creator))) throw new InputError("The creator must be one of the members.");
  // Numbers only: Number(null), Number("") and Number(true) would quietly read as no notice or 1 approval.
  const threshold = body?.threshold;
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > members.length)
    throw new InputError(`Approvals needed must be 1 to ${members.length}.`);
  const noticeSec = body?.noticeSec;
  if (!Number.isInteger(noticeSec) || noticeSec < 0 || noticeSec > MAX_NOTICE_SEC) throw new InputError("The notice must be 0 to 30 days.");
  return { members, threshold, noticeSec };
}

export function parseLock(body: any): LockInput {
  const creator = parseKey(body?.creator, "The creator");
  return {
    creator,
    rules: body?.members === undefined ? null : parseRules(body, creator),
    amount: parseAmount(body?.amount ?? "0", "The amount"),
    switches: { mint: body?.switches?.mint === true, freeze: body?.switches?.freeze === true },
  };
}

const sameRules = (r: Rules, ms: multisig.accounts.Multisig) =>
  r.threshold === ms.threshold &&
  r.noticeSec === ms.timeLock &&
  // As Token Desk makes them: no key that changes the rules alone, and every member can propose, vote and run.
  ms.configAuthority.equals(PublicKey.default) &&
  ms.members.every((x) => x.permissions.mask === multisig.types.Permissions.all().mask) &&
  r.members.length === ms.members.length &&
  r.members.every((m) => ms.members.some((x) => x.key.equals(m)));

// The confirm dialog shows the rules, so a lock must never land under rules other than the ones shown: an
// existing vault keeps its own, and a request that names different ones is refused, not quietly ignored.
export function buildLock(input: LockInput, token: Token, opts: { existing: multisig.accounts.Multisig | null; treasury: PublicKey; blockhash: string }) {
  const { creator, rules } = input;
  const { multisigPda, vault } = vaultOf(creator);
  const program = tokenProgram(token);
  const mint = new PublicKey(token.mint);
  const ixs: TransactionInstruction[] = [];
  if (opts.existing) {
    if (rules && !sameRules(rules, opts.existing))
      throw new InputError(
        `This wallet already has a vault (${opts.existing.threshold} of ${opts.existing.members.length}, ${opts.existing.timeLock} s notice${opts.existing.configAuthority.equals(PublicKey.default) ? "" : ", and a key that can change its rules alone"}). Locking adds to it under those rules.`,
      );
  } else {
    if (!rules) throw new InputError("Choose the vault's members, approvals and notice.");
    const { Permissions } = multisig.types;
    ixs.push(
      multisig.instructions.multisigCreateV2({
        createKey: creator,
        creator,
        multisigPda,
        configAuthority: null, // no single key can change the rules later, the creator included
        timeLock: rules.noticeSec,
        members: rules.members.map((key) => ({ key, permissions: Permissions.all() })),
        threshold: rules.threshold,
        treasury: opts.treasury,
        rentCollector: null,
      }),
    );
  }
  // Always: the vault then appears in this transaction, which is how it is found again from a switch it holds.
  const vaultAta = ata(token, vault);
  ixs.push(createAssociatedTokenAccountIdempotentInstruction(creator, vaultAta, vault, mint, program));
  if (input.amount > 0n)
    ixs.push(createTransferCheckedInstruction(ata(token, creator), mint, vaultAta, creator, input.amount, token.decimals, [], program));
  const me = creator.toBase58();
  if (input.switches.mint) {
    if (token.mintAuthority !== me) throw new InputError("This wallet doesn't hold the mint switch.");
    ixs.push(createSetAuthorityInstruction(mint, creator, AuthorityType.MintTokens, vault, [], program));
  }
  if (input.switches.freeze) {
    if (token.freezeAuthority !== me) throw new InputError("This wallet doesn't hold the freeze switch.");
    ixs.push(createSetAuthorityInstruction(mint, creator, AuthorityType.FreezeAccount, vault, [], program));
  }
  if (input.amount === 0n && !input.switches.mint && !input.switches.freeze) throw new InputError("Nothing to lock: give an amount or a switch.");
  return { transaction: toTx(creator, ixs, opts.blockhash), multisig: multisigPda.toBase58(), vault: vault.toBase58() };
}

// --- Propose: a vault transaction, its proposal, and the proposer's own approval, in one transaction ---

export function parsePropose(body: any): { creator: PublicKey; multisig: PublicKey; action: ProposeAction } {
  const creator = parseKey(body?.creator, "The proposer");
  const ms = parseKey(body?.multisig, "The vault");
  const a = body?.action;
  let action: ProposeAction;
  if (a?.kind === "move" || a?.kind === "mint") {
    parseKey(a.to, "The receiving wallet");
    action = { kind: a.kind, amount: parseAmount(a.amount, "The amount").toString(), to: a.to };
  } else if (a?.kind === "burn") action = { kind: "burn", amount: parseAmount(a.amount, "The amount").toString() };
  else if (a?.kind === "giveUp" && (a.which === "mint" || a.which === "freeze")) action = { kind: "giveUp", which: a.which };
  else throw new InputError("Unknown action.");
  if ("amount" in action && BigInt(action.amount) === 0n) throw new InputError("The amount must be more than zero.");
  return { creator, multisig: ms, action };
}

export function buildPropose(
  input: { creator: PublicKey; multisig: PublicKey; action: ProposeAction },
  token: Token,
  state: { multisig: multisig.accounts.Multisig; blockhash: string },
) {
  const { creator, action } = input;
  const multisigPda = input.multisig;
  if (!state.multisig.members.some((m) => m.key.equals(creator))) throw new InputError("This wallet isn't a member of the vault.");
  const [vault] = multisig.getVaultPda({ multisigPda, index: 0 });
  const program = tokenProgram(token);
  const mint = new PublicKey(token.mint);
  const vaultAta = ata(token, vault);
  const prep: TransactionInstruction[] = []; // run by the proposer now, so the vault never pays rent
  let inner: TransactionInstruction;
  if (action.kind === "move" || action.kind === "mint") {
    const to = new PublicKey(action.to);
    const toAta = ata(token, to);
    prep.push(createAssociatedTokenAccountIdempotentInstruction(creator, toAta, to, mint, program));
    if (action.kind === "mint" && token.mintAuthority !== vault.toBase58()) throw new InputError("The vault doesn't hold the mint switch.");
    inner =
      action.kind === "move"
        ? createTransferCheckedInstruction(vaultAta, mint, toAta, vault, BigInt(action.amount), token.decimals, [], program)
        : createMintToCheckedInstruction(mint, toAta, vault, BigInt(action.amount), token.decimals, [], program);
  } else if (action.kind === "burn") {
    inner = createBurnCheckedInstruction(vaultAta, mint, vault, BigInt(action.amount), token.decimals, [], program);
  } else {
    const held = action.which === "mint" ? token.mintAuthority : token.freezeAuthority;
    if (held !== vault.toBase58()) throw new InputError(`The vault doesn't hold the ${action.which} switch.`);
    const type = action.which === "mint" ? AuthorityType.MintTokens : AuthorityType.FreezeAccount;
    inner = createSetAuthorityInstruction(mint, vault, type, null, [], program);
  }
  const transactionIndex = BigInt(state.multisig.transactionIndex.toString()) + 1n;
  const transactionMessage = new TransactionMessage({ payerKey: vault, recentBlockhash: state.blockhash, instructions: [inner] });
  const ixs = [
    ...prep,
    multisig.instructions.vaultTransactionCreate({
      multisigPda,
      transactionIndex,
      creator,
      vaultIndex: 0,
      ephemeralSigners: 0,
      transactionMessage,
      memo: "Token Desk",
    }),
    multisig.instructions.proposalCreate({ multisigPda, transactionIndex, creator }),
    multisig.instructions.proposalApprove({ multisigPda, transactionIndex, member: creator }),
  ];
  return {
    transaction: toTx(creator, ixs, state.blockhash),
    multisig: multisigPda.toBase58(),
    vault: vault.toBase58(),
    index: transactionIndex.toString(),
  };
}

// --- Vote and execute ---

export function parseVote(body: any) {
  const vote = body?.vote;
  if (vote !== "approve" && vote !== "reject") throw new InputError("Vote approve or reject.");
  return {
    member: parseKey(body?.member, "The member"),
    multisig: parseKey(body?.multisig, "The vault"),
    index: parseAmount(body?.index, "The proposal number"),
    vote: vote as "approve" | "reject",
  };
}

export function buildVote(input: ReturnType<typeof parseVote>, state: { multisig: multisig.accounts.Multisig; blockhash: string }) {
  if (!state.multisig.members.some((m) => m.key.equals(input.member))) throw new InputError("This wallet isn't a member of the vault.");
  const args = { multisigPda: input.multisig, transactionIndex: input.index, member: input.member };
  const ix = input.vote === "approve" ? multisig.instructions.proposalApprove(args) : multisig.instructions.proposalReject(args);
  const [vault] = multisig.getVaultPda({ multisigPda: input.multisig, index: 0 });
  return { transaction: toTx(input.member, [ix], state.blockhash), multisig: input.multisig.toBase58(), vault: vault.toBase58(), index: input.index.toString() };
}

// Squads' builder reads the stored vault transaction through this, so it needs only an account reader.
export type ReadAccount = (key: PublicKey) => Promise<AccountInfo<Buffer> | null>;

export async function buildExecute(
  input: { member: PublicKey; multisig: PublicKey; index: bigint },
  state: { multisig: multisig.accounts.Multisig; blockhash: string; read: ReadAccount },
) {
  if (!state.multisig.members.some((m) => m.key.equals(input.member))) throw new InputError("This wallet isn't a member of the vault.");
  const connection = { getAccountInfo: (key: PublicKey) => state.read(key) } as any;
  const { instruction, lookupTableAccounts } = await multisig.instructions.vaultTransactionExecute({
    connection,
    multisigPda: input.multisig,
    transactionIndex: input.index,
    member: input.member,
  });
  const [vault] = multisig.getVaultPda({ multisigPda: input.multisig, index: 0 });
  return {
    transaction: toTx(input.member, [instruction], state.blockhash, lookupTableAccounts),
    multisig: input.multisig.toBase58(),
    vault: vault.toBase58(),
    index: input.index.toString(),
  };
}

// --- Reading a vault back, from public accounts only ---

export const decodeMultisig = (data: Uint8Array) => multisig.accounts.Multisig.deserialize(Buffer.from(data))[0];

const STATUS: Record<string, ProposalStatus> = {
  Draft: "draft",
  Active: "active",
  Rejected: "rejected",
  Approved: "approved",
  Executing: "executing",
  Executed: "executed",
  Cancelled: "cancelled",
};
const OPEN = new Set<ProposalStatus>(["draft", "active", "approved", "executing"]);
const SHOW_ENDED = 3;

const u64 = (data: Uint8Array, at: number) => Buffer.from(data).readBigUInt64LE(at);

// What a vault transaction does to this token. Anything we can't read is "other", never left out.
// As read from the chain: a move or mint names the receiving token account; the API swaps in its owner.
export type RawAction = VaultAction & { toAccount?: string };
export type RawVault = Omit<TeamVault, "proposals"> & { proposals: (Omit<VaultProposal, "actions"> & { actions: RawAction[] })[] };

export function describe(message: multisig.accounts.VaultTransaction["message"], token: Token, vault: PublicKey): RawAction[] {
  const keys = message.accountKeys;
  const program = tokenProgram(token);
  const mint = token.mint;
  const vaultAta = ata(token, vault).toBase58();
  return message.instructions.map((ix): RawAction => {
    const data = Uint8Array.from(ix.data as ArrayLike<number>);
    const acct = (i: number) => keys[(ix.accountIndexes as ArrayLike<number>)[i]]?.toBase58();
    if (!keys[ix.programIdIndex]?.equals(program) || data.length === 0) return { kind: "other" };
    // Too short for the amount it carries (the chain would refuse it too): "other", and the rest still read.
    if (data[0] !== 6 && data.length < 9) return { kind: "other" };
    switch (data[0]) {
      case 3: // Transfer: source, destination, authority
        return acct(0) === vaultAta ? { kind: "move", amount: u64(data, 1).toString(), to: null, toAccount: acct(1) } : { kind: "other" };
      case 12: // TransferChecked: source, mint, destination, authority. From another account it isn't the vault's tokens.
        return acct(0) === vaultAta && acct(1) === mint ? { kind: "move", amount: u64(data, 1).toString(), to: null, toAccount: acct(2) } : { kind: "other" };
      case 7: // MintTo: mint, destination, authority
      case 14: // MintToChecked
        return acct(0) === mint ? { kind: "mint", amount: u64(data, 1).toString(), to: null, toAccount: acct(1) } : { kind: "other" };
      case 8: // Burn: account, mint, authority
      case 15: // BurnChecked
        return acct(1) === mint ? { kind: "burn", amount: u64(data, 1).toString() } : { kind: "other" };
      case 6: {
        // SetAuthority: [6, type, option, pubkey?]. A missing option byte or key must not read as "given up".
        if (acct(0) !== mint || (data[1] !== 0 && data[1] !== 1) || !(data[2] === 0 || (data[2] === 1 && data.length >= 35))) return { kind: "other" };
        const to = data[2] === 1 ? new PublicKey(data.subarray(3, 35)).toBase58() : null;
        return { kind: "switch", which: data[1] === 0 ? "mint" : "freeze", to };
      }
      default:
        return { kind: "other" };
    }
  });
}

export interface ProposalAccounts {
  index: bigint;
  proposal: Uint8Array | null;
  transaction: Uint8Array | null;
}

// The proposal accounts worth reading: the newest few, oldest last. Older ones Squads already marks stale.
export function proposalIndexes(ms: multisig.accounts.Multisig, max = 10): bigint[] {
  const last = BigInt(ms.transactionIndex.toString());
  const stale = BigInt(ms.staleTransactionIndex.toString());
  const out: bigint[] = [];
  for (let i = last; i > stale && i > 0n && out.length < max; i--) out.push(i);
  return out;
}

export function proposalAddresses(multisigPda: PublicKey, index: bigint) {
  return {
    proposal: multisig.getProposalPda({ multisigPda, transactionIndex: index })[0],
    transaction: multisig.getTransactionPda({ multisigPda, index })[0],
  };
}

// A rules change, from Squads' config transactions.
function describeRules(data: Uint8Array): RawAction[] {
  const ct = multisig.accounts.ConfigTransaction.deserialize(Buffer.from(data))[0];
  return ct.actions.map((a): RawAction => {
    switch (a.__kind) {
      case "AddMember":
        return { kind: "rules", change: "addMember", value: a.newMember.key.toBase58() };
      case "RemoveMember":
        return { kind: "rules", change: "removeMember", value: a.oldMember.toBase58() };
      case "ChangeThreshold":
        return { kind: "rules", change: "threshold", value: String(a.newThreshold) };
      case "SetTimeLock":
        return { kind: "rules", change: "notice", value: String(a.newTimeLock) };
      case "AddSpendingLimit":
      case "RemoveSpendingLimit":
        return { kind: "rules", change: "spendingLimit", value: null };
      default:
        return { kind: "rules", change: "other", value: null };
    }
  });
}

function describeAny(data: Uint8Array, token: Token, vault: PublicKey): RawAction[] {
  try {
    return describe(multisig.accounts.VaultTransaction.deserialize(Buffer.from(data))[0].message, token, vault);
  } catch {
    try {
      return describeRules(data);
    } catch {
      return [{ kind: "other" }];
    }
  }
}

export function readVault(args: {
  multisigPda: PublicKey;
  ms: multisig.accounts.Multisig;
  createdBy: string;
  holds: bigint;
  token: Token;
  proposals: ProposalAccounts[];
}): RawVault {
  const { ms, token } = args;
  const [vault] = multisig.getVaultPda({ multisigPda: args.multisigPda, index: 0 });
  const notice = ms.timeLock;
  const read = args.proposals
    .filter((p) => p.proposal)
    .flatMap((p) => {
      let prop: multisig.accounts.Proposal;
      try {
        prop = multisig.accounts.Proposal.deserialize(Buffer.from(p.proposal!))[0];
      } catch {
        return []; // one unreadable account must not hide the rest of the vault
      }
      const kind = prop.status.__kind;
      const status = STATUS[kind] ?? "draft";
      const approvedAt = kind === "Approved" ? Number((prop.status as { timestamp: unknown }).timestamp) : null;
      const actions = p.transaction ? describeAny(p.transaction, token, vault) : [{ kind: "other" as const }];
      return {
        index: p.index.toString(),
        status,
        approvals: prop.approved.map((k) => k.toBase58()),
        rejections: prop.rejected.map((k) => k.toBase58()),
        approvedAt,
        readyAt: approvedAt == null ? null : approvedAt + notice,
        actions,
        impact: null,
      } as RawVault["proposals"][number];
    });
  const open = read.filter((p) => OPEN.has(p.status));
  const ended = read.filter((p) => !OPEN.has(p.status)).slice(0, SHOW_ENDED);
  const v = vault.toBase58();
  return {
    multisig: args.multisigPda.toBase58(),
    vault: v,
    createdBy: args.createdBy,
    threshold: ms.threshold,
    members: ms.members.map((m) => m.key.toBase58()),
    noticeSec: notice,
    rulesKey: ms.configAuthority.equals(PublicKey.default) ? null : ms.configAuthority.toBase58(),
    holds: args.holds.toString(),
    sharePct: token.supply > 0n ? Number((args.holds * 1_000_000n) / token.supply) / 10_000 : null,
    switches: { mint: token.mintAuthority === v, freeze: token.freezeAuthority === v },
    proposals: [...open, ...ended],
  };
}

// Anything else at a token account's address (a PDA someone sent lamports to, say) holds none of the token.
type RawAccount = { data: Uint8Array; owner: string };
// Classic SPL: exactly 165 bytes (a Multisig is 355, a Mint 82). Token-2022: 165, or longer with AccountType::Account
// (2) at byte 165, which a mint with extensions (1) lacks; 355 bytes is always a Multisig there, as in its own unpack.
const isTokenAccount = (acc: RawAccount) =>
  (acc.owner === TOKEN_PROGRAM_ID.toBase58() && acc.data.length === 165) ||
  (acc.owner === TOKEN_2022_PROGRAM_ID.toBase58() && (acc.data.length === 165 || (acc.data.length > 165 && acc.data.length !== 355 && acc.data[165] === 2)));
// A token account's owner sits at bytes 32..64, the same in both token programs.
export const tokenAccountOwner = (acc: RawAccount) => (isTokenAccount(acc) ? new PublicKey(acc.data.subarray(32, 64)).toBase58() : null);
// And its amount at bytes 64..72.
export const tokenAccountAmount = (acc: RawAccount) => (isTokenAccount(acc) ? u64(acc.data, 64) : 0n);
