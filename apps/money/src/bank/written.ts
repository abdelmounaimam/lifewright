// The lines that came from no bank: written by hand, told to the assistant, or read from a file of the bank.
// They sit among the bank's own lines, on an account of their own that has no balance: every screen, search,
// category and total reads them like the others.

import type { BankTransaction } from "./types";

/** The account of these lines. No row of fin_accounts has it. */
export const WRITTEN_ACCOUNT = "written";
/** One by one, by the person or their assistant. */
export const HAND_PREFIX = "hand_";
/** From a file the bank let them download. */
export const FILE_PREFIX = "file_";

export const isWritten = (t: Pick<BankTransaction, "accountId">): boolean =>
	t.accountId === WRITTEN_ACCOUNT;

export const isFromFile = (t: Pick<BankTransaction, "id">): boolean =>
	t.id.startsWith(FILE_PREFIX);
