// What the app and the API agree on for team vaults. No imports, so the app can import it type-only.

// One thing a vault transaction does to this token, read from its instructions.
export type VaultAction =
  | { kind: "move"; amount: string; to: string | null } // raw units; `to` is the receiving wallet when known
  | { kind: "burn"; amount: string }
  | { kind: "mint"; amount: string; to: string | null }
  | { kind: "switch"; which: "mint" | "freeze"; to: string | null } // to: null = given up for good
  // A change to the vault's own rules (made in Squads' app, for example): holders need to see these most.
  | { kind: "rules"; change: "addMember" | "removeMember" | "threshold" | "notice" | "spendingLimit" | "other"; value: string | null }
  | { kind: "other" }; // anything else: shown as "something we can't read", never as harmless

export type ProposalStatus = "draft" | "active" | "rejected" | "approved" | "executing" | "executed" | "cancelled";

export interface VaultProposal {
  index: string;
  status: ProposalStatus;
  approvals: string[];
  rejections: string[];
  approvedAt: number | null; // unix seconds
  readyAt: number | null; // approvedAt + the vault's notice: the earliest it can run
  actions: VaultAction[];
  // What selling a "move" at once would do to the price, from live Jupiter quotes. null = couldn't check.
  impact: { usd: number | null; costPct: number | null } | null;
}

export interface TeamVault {
  multisig: string;
  vault: string; // the vault's address: holds the tokens and switches
  createdBy: string;
  threshold: number;
  members: string[];
  noticeSec: number;
  // A wallet that can change members, approvals and notice on its own, with no vote and no notice. null = none:
  // rules change only through proposals, under the same approvals and notice.
  rulesKey: string | null;
  holds: string; // raw units of this token in the vault
  sharePct: number | null; // of the current supply
  switches: { mint: boolean; freeze: boolean }; // which of this token's switches the vault holds
  proposals: VaultProposal[]; // newest first: open ones, then the last few that ended
}

export interface VaultLookup {
  vaults: TeamVault[]; // vaults that hold this token, its switches, or plans for them
  own: TeamVault | null; // the asking wallet's vault, related to this token or not: a wallet has at most one
  checked: string[]; // the team wallets whose vault was looked for
  at: string;
}

// What the app asks the API to build. Amounts are raw units as decimal strings.
export type ProposeAction =
  | { kind: "move"; amount: string; to: string }
  | { kind: "burn"; amount: string }
  | { kind: "mint"; amount: string; to: string }
  | { kind: "giveUp"; which: "mint" | "freeze" };

// An unsigned transaction for the phone to sign: the API never holds a key.
export interface BuiltTx {
  transaction: string; // base64, v0
  lastValidBlockHeight: string;
  multisig: string;
  vault: string;
  index?: string;
}

// --- Locks and vesting (Streamflow, Jupiter Lock) ---

export type LockSource = "Streamflow" | "Jupiter Lock";
export type SourceStatus = { name: LockSource; status: "ok" | "too many" | "failed"; found: number };

export interface TokenLocks {
  sources: SourceStatus[];
  locked: string; // raw units still locked now, across the sources that answered
  lockedPct: number | null; // of the current supply
  count: number; // locks with something still locked
  cancelable: { count: number; raw: string }; // of those, ones their maker can take back early
  nextUnlock: { at: number; raw: string } | null; // earliest upcoming unlock of 0.01%+ of supply, summed over locks unlocking then
  allUnlockedAt: number | null; // null when nothing is locked, or when some lock never fully unlocks
  neverUnlock: number; // locks that never fully unlock
  biggest: { source: LockSource; address: string; recipient: string; raw: string; until: number; kind: "lock" | "vesting"; cancelable: boolean }[];
  at?: string;
}
