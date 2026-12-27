// The lines that came from no bank: written by hand, told to the assistant, or read from a file of the bank.
// They sit among the bank's own lines, on an account of their own: every screen, search, category and total
// reads them like the others. Without a bank its balance is the one they told (finance/engine/balance.ts).

import type { BankTransaction } from "./types";

/** The account of these lines. No row of fin_accounts has it. */
export const WRITTEN_ACCOUNT = "written";
/** Paid with notes taken out before: it left the account with them, so it does not leave it again. */
export const WRITTEN_CASH = "written_cash";
/** One by one, by the person or their assistant. */
export const HAND_PREFIX = "hand_";
/** From a file the bank let them download. */
export const FILE_PREFIX = "file_";

export const isWritten = (t: Pick<BankTransaction, "accountId">): boolean =>
	t.accountId === WRITTEN_ACCOUNT || t.accountId === WRITTEN_CASH;

export const isPaidInCash = (t: Pick<BankTransaction, "accountId">): boolean =>
	t.accountId === WRITTEN_CASH;

export const isFromFile = (t: Pick<BankTransaction, "id">): boolean =>
	t.id.startsWith(FILE_PREFIX);
