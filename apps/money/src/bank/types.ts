// Normalized bank model shared by every provider (mock, Enable Banking).
// Amounts are always integers in the smallest unit of their currency ("cents" in every name). Dates are ISO strings: YYYY-MM-DD for days, full ISO for instants.

export type ProviderId = "mock" | "enablebanking";

/** Where the lines come from: a bank, the demo bank, or none (only what the person told and wrote). */
export type ProviderKind = ProviderId | "none";

export type AccountType = "current" | "savings" | "pocket";

export interface BankAccount {
	/** Stable across syncs and re-consents (never the provider's per-session uid). */
	id: string;
	provider: ProviderId;
	name: string;
	/** Masked IBAN ("GB12 **** **** **** 0417"), null for pockets and vaults that have none. */
	iban: string | null;
	currency: string;
	type: AccountType;
}

export type BalanceKind = "booked" | "available";

export interface Balance {
	accountId: string;
	/** Signed integer cents. */
	amountCents: number;
	currency: string;
	/** YYYY-MM-DD or full ISO instant. */
	asOf: string;
	kind: BalanceKind;
}

export type TransactionStatus = "booked" | "pending";

export interface BankTransaction {
	/** Stable across syncs: the same bank movement always gets the same id. */
	id: string;
	accountId: string;
	/** YYYY-MM-DD */
	bookingDate: string;
	/** YYYY-MM-DD */
	valueDate: string;
	/** Signed integer cents, negative = money out. */
	amountCents: number;
	currency: string;
	/** Raw description as the bank sends it. */
	description: string;
	counterparty: string | null;
	/** Cleaned merchant or counterparty name, see merchant.ts. */
	merchant: string;
	/** ISO 18245 merchant category code, card payments only. */
	mcc?: string;
	status: TransactionStatus;
	/** Movement between the person's own accounts or pockets: excluded from spending. */
	internalTransfer: boolean;
}

export type ConsentStatus = "none" | "active" | "expiring" | "expired";

export interface Consent {
	status: ConsentStatus;
	/** ISO instant, null when there is no consent. */
	validUntil: string | null;
	aspsp: { name: string; country: string } | null;
}

export interface DateRange {
	/** YYYY-MM-DD, inclusive */
	from: string;
	/** YYYY-MM-DD, inclusive */
	to: string;
}

/**
 * The user is in front of the app. Passing these headers marks the bank call as attended,
 * so it does not count against the PSD2 limit of unattended accesses (see enable-banking.ts).
 */
export interface PsuContext {
	ipAddress: string;
	userAgent?: string;
}

export type BankErrorCode =
	| "consent_expired" // session expired, revoked or closed: send the user through startAuth again
	| "rate_limited" // bank or aggregator limit hit, see retryAfterSeconds
	| "auth" // our application credentials are wrong (JWT, key, app id)
	| "bad_request"
	| "not_found"
	| "aspsp" // the bank failed or timed out
	| "network"
	| "config";

export class BankError extends Error {
	readonly code: BankErrorCode;
	readonly status?: number;
	readonly retryAfterSeconds?: number;
	/** Provider error code, e.g. Enable Banking "EXPIRED_SESSION". */
	readonly providerCode?: string;

	constructor(
		code: BankErrorCode,
		message: string,
		opts: {
			status?: number;
			retryAfterSeconds?: number;
			providerCode?: string;
			cause?: unknown;
		} = {},
	) {
		super(
			message,
			opts.cause === undefined ? undefined : { cause: opts.cause },
		);
		this.name = "BankError";
		this.code = code;
		this.status = opts.status;
		this.retryAfterSeconds = opts.retryAfterSeconds;
		this.providerCode = opts.providerCode;
	}
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDay(s: string): boolean {
	return DAY_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

export function toIsoDay(d: Date): string {
	return d.toISOString().slice(0, 10);
}
