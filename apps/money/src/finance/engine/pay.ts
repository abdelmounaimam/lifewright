// What a month's pay is worth when it is not the bank's balance that says it: what was told is what is
// expected, what was received takes its place as it comes, never the two together. A figure too low is a
// nuisance, one too high is a debt: in doubt, money in is taken for a part of the pay that was told.

import { merchantKey } from "#/bank/merchant";
import { HAND_PREFIX } from "#/bank/written";

import type { Cents, Settings, TxRow } from "../contract";
import { norm } from "./util";

/** What arrives beside a pay: profit share, leave paid out, a bonus, expenses, a refund, interest. */
const NOT_SALARY =
	/interessement|participation|indemnite|conges payes|prime|bonus|refund|remboursement|reimbursement|expenses|profit share|severance|holiday pay|cashback|interest|interets/;
const SALARY_WORD =
	/salaire|salary|payroll|paycheck|paycheque|direct deposit|\bpaie\b|\bwages?\b|\bgehalt\b|\blohn\b|\bnomina\b|\bstipendio\b/;
/** "Pay", "Pay from the hospital"; not a way to pay, nor money paid back. */
const PAY_WORD =
	/(?<!\b(apple|google|samsung|amazon|shop|sick|to) )\bpay\b(?! (back|later|pal|off)\b)/;
/** What a person writes of money that is no pay. A bank line can hold these words in the name of an
 * employer: only what was written by hand is read for them. */
const SOLD_OR_GIVEN =
	/\b(sold|sale|selling|vendu|vente|verkauft?|vendido|venta|gift|present|birthday|cadeau|anniversaire|geschenk|regalo|won|lent|loan|savings?|epargne|erspartes|ahorros|risparmi)\b/;

/** From this share of the pay that was told, a sum that lands near the pay day is taken for the pay (or
 * what came of it): the lower figure, until they say it is something else. */
export const PART_OF_PAY = 0.25;

export const byHand = (t: { id?: string }): boolean =>
	t.id?.startsWith(HAND_PREFIX) ?? false;

type MoneyIn = Pick<
	TxRow,
	| "category"
	| "amountCents"
	| "description"
	| "counterparty"
	| "merchant"
	| "internalTransfer"
>;
type PaySettings = Pick<Settings, "payday">;

/** What the words of a line say of it: a pay, surely something else, or nothing. */
export function saysPay(
	t: Pick<MoneyIn, "counterparty" | "description" | "merchant"> & {
		id?: string;
	},
	{ payday }: PaySettings,
): "pay" | "other" | null {
	// what they answered comes before any word
	if (payday.notPay?.includes(merchantKey(t.merchant))) return "other";
	const hay = norm(`${t.counterparty ?? ""} ${t.description} ${t.merchant}`);
	// the line says so itself, a new employer's too
	if (SALARY_WORD.test(hay)) return "pay";
	if (NOT_SALARY.test(hay)) return "other";
	if (PAY_WORD.test(hay)) return "pay";
	if (byHand(t) && SOLD_OR_GIVEN.test(hay)) return "other";
	const hints = payday.employerHints.map(norm).filter(Boolean);
	return hints.some((h) => hay.includes(h)) ? "pay" : null;
}

/** Money in that nobody transferred to themselves. */
export const isMoneyIn = (t: MoneyIn): boolean =>
	t.category === "INCOME" && !t.internalTransfer && t.amountCents > 0;

/** The pay of a month nobody read from a balance. */
export interface MonthPay {
	/** the pays that landed, and what is taken for one until they say */
	landed: Cents;
	/** money in that may be the pay: nothing says it is, nothing says it is not */
	doubt: Cents;
	/** what is still expected of the pay that was told */
	expected: Cents;
	/** paid once a month, and it came: smaller than told, it is what counts */
	came: boolean;
	/** the lines they can settle in one word, the largest first */
	ask: TxRow[];
}

/** What is still to come of the pay that was told, once some of it landed. */
export function stillExpected({
	told,
	received,
	doubt,
	came,
	paysLeft,
	each,
}: {
	told: Cents;
	received: Cents;
	doubt: Cents;
	/** paid once a month, and the pay of the month came: less than told is what it was */
	came: boolean;
	/** how many pay days have not brought theirs; null when the days are not known */
	paysLeft: number | null;
	/** what one of them brings */
	each: Cents;
}): Cents {
	if (came || (paysLeft !== null && paysLeft <= 0)) return 0;
	const rest = Math.max(0, told - received - doubt);
	return paysLeft === null ? rest : Math.min(rest, Math.round(paysLeft * each));
}
