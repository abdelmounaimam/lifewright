// Enable Banking client (PSD2 AIS, read only): the accounts of one person at one bank.
// API reference: https://enablebanking.com/docs/api/reference/  Quick start: https://enablebanking.com/docs/api/quick-start/
//
// Why an aggregator: most banks have no public API for a personal account. Enable Banking is a licensed
// PSD2 provider that reaches the banks of Europe for us. Its users report that it is free for one's own
// accounts; its site gives no price for that.
//
// One time setup, by the person whose accounts they are:
// 1. Sign up at https://enablebanking.com/cp (Control Panel), "API applications", register a new
//    application in the PRODUCTION environment. Let the panel generate the key pair: it downloads
//    "<application id>.pem" (the private key; never commit it). The application id is the JWT kid.
// 2. Give the redirect URL https://<domain>/api/bank/callback. Any other one is refused with
//    REDIRECT_URI_NOT_ALLOWED. Its users report that it must start with https (the documentation does not
//    say), so the app is put online first.
// 3. The new app is "Inactive". Click "Activate by linking accounts" and go through the bank's
//    authorisation with their own account: the app becomes active in RESTRICTED mode, which only
//    ever sees accounts linked to it. That is exactly what a personal app needs. The link
//    does not authorise the app by itself: the app still runs startAuth/completeAuth once.
// 4. Set the env vars below on the server, then open the app and click "Connect":
//    startAuth -> the bank's own confirmation -> redirect to /api/bank/callback?code&state -> completeAuth.
// 5. Run a long backfill right after completeAuth (strategy "longest"): many banks only give more
//    than 90 days of history in the minutes that follow that confirmation.
//
// Env vars:
//   ENABLE_BANKING_APP_ID            application id, used as JWT kid. Set, it leaves the demo behind
//   ENABLE_BANKING_PRIVATE_KEY       PEM content (its line breaks may be lost or written "\n"), or
//   ENABLE_BANKING_PRIVATE_KEY_PATH  path to the .pem file
//   BANK_NAME                        the bank as Enable Banking names it; startAuth lists the names when
//                                    it knows none like it
//   BANK_COUNTRY                     its country, two letters; default: the person's
//   ENABLE_BANKING_API_URL           default https://api.enablebanking.com
//   ENABLE_BANKING_CONSENT_DAYS      default 180, clamped to the bank's maximum_consent_validity
//
// PSD2 constraint: a bank may refuse more than 4 accesses per account per rolling 24 h when the user
// is not present (RTS article 36(5)(b)). Background syncs must go through canSyncNow(). When the user
// is in the app, pass a PsuContext: the Psu-Ip-Address and Psu-User-Agent headers mark the call as
// attended and it does not count against the limit. Hitting the limit returns 429
// ASPSP_RATE_LIMIT_EXCEEDED, which we never retry.
//
// Consent: the bank asks for a confirmation again when access.valid_until passes (180 days at most for most
// banks). Session errors (EXPIRED_SESSION, REVOKED_SESSION, CLOSED_SESSION) mark the stored session
// expired and surface as BankError("consent_expired"): the UI then offers to reconnect.

import {
	createHash,
	createHmac,
	createPrivateKey,
	sign as cryptoSign,
	type KeyObject,
} from "node:crypto";
import { readFileSync } from "node:fs";

import { tidyPem } from "@lifewright/app/env";

import { currencyDigits } from "#/lib/money";

import { cleanMerchant } from "./merchant";
import { hasPockets, isPocketMove, POCKET_MERCHANT } from "./pockets";
import type { BankProvider } from "./provider";
import {
	type AccountType,
	type Balance,
	type BalanceKind,
	type BankAccount,
	BankError,
	type BankTransaction,
	type Consent,
	type DateRange,
	isIsoDay,
	type PsuContext,
	toIsoDay,
} from "./types";

// ---------------------------------------------------------------- raw API shapes (subset we use)

export interface EbAmount {
	amount: string;
	currency: string;
}

export interface EbAccountIdentification {
	iban?: string;
	other?: { identification?: string; scheme_name?: string };
}

export interface EbParty {
	name?: string | null;
}

export interface EbSessionAccount {
	uid: string;
	account_id?: EbAccountIdentification | null;
	name?: string | null;
	details?: string | null;
	product?: string | null;
	currency?: string | null;
	cash_account_type?: string | null; // CACC current, SVGS savings, CARD...
	usage?: string | null; // PRIV | ORGA
	identification_hash?: string | null;
}

export interface EbSessionResponse {
	session_id: string;
	accounts: EbSessionAccount[];
	aspsp: { name: string; country: string };
	psu_type?: string;
	access: { valid_until: string };
}

export interface EbAuthResponse {
	url: string;
	authorization_id: string;
	psu_id_hash?: string;
}

export interface EbAspsp {
	name: string;
	country: string;
	bic?: string;
	logo?: string;
	beta?: boolean;
	/** Seconds. */
	maximum_consent_validity?: number;
	psu_types?: string[];
}

export interface EbBalance {
	name?: string;
	balance_amount: EbAmount;
	/** ISO 20022: CLBD, ITBD, OPBD, PRCD, CLAV, ITAV, OPAV, FWAV, XPCD, VALU, INFO, OTHR */
	balance_type: string;
	reference_date?: string | null;
	last_change_date_time?: string | null;
}

export interface EbTransaction {
	entry_reference?: string | null;
	transaction_id?: string | null;
	merchant_category_code?: string | null;
	transaction_amount: EbAmount;
	creditor?: EbParty | null;
	creditor_account?: EbAccountIdentification | null;
	debtor?: EbParty | null;
	debtor_account?: EbAccountIdentification | null;
	bank_transaction_code?: {
		description?: string | null;
		code?: string | null;
		sub_code?: string | null;
	} | null;
	credit_debit_indicator: "CRDT" | "DBIT";
	/** BOOK, PDNG, HOLD, SCHD, CNCL, RJCT, OTHR */
	status: string;
	booking_date?: string | null;
	value_date?: string | null;
	transaction_date?: string | null;
	balance_after_transaction?: EbAmount | null;
	reference_number?: string | null;
	remittance_information?: string[] | null;
	note?: string | null;
}

export interface EbTransactionsPage {
	transactions: EbTransaction[];
	continuation_key?: string | null;
}

interface EbErrorBody {
	message?: string;
	code?: number;
	error?: string;
	detail?: unknown;
}

// ---------------------------------------------------------------- session persistence

export interface StoredAccount {
	/** Stable id exposed to the app (BankAccount.id). */
	id: string;
	/** Enable Banking uid, changes with every new session. */
	uid: string;
	name: string;
	iban: string | null;
	/** what tells that a transfer goes to this account, without keeping its IBAN (ibanHash). Null: the bank
	 * gives none */
	ibanHash: string | null;
	currency: string;
	type: AccountType;
}

export interface StoredSession {
	sessionId: string;
	aspsp: { name: string; country: string };
	/** ISO instant from access.valid_until */
	validUntil: string;
	accounts: StoredAccount[];
	createdAt: string;
	status: "active" | "expired";
}

/** Implemented by the app with Postgres: one row per person. */
export interface SessionStore {
	load(): Promise<StoredSession | null>;
	save(session: StoredSession): Promise<void>;
	clear(): Promise<void>;
}

export class MemorySessionStore implements SessionStore {
	#session: StoredSession | null;
	constructor(initial: StoredSession | null = null) {
		this.#session = initial;
	}
	async load() {
		return this.#session;
	}
	async save(session: StoredSession) {
		this.#session = session;
	}
	async clear() {
		this.#session = null;
	}
}

// ---------------------------------------------------------------- JWT

const JWT_ISS = "enablebanking.com";
const JWT_AUD = "api.enablebanking.com";
/** The API rejects tokens living more than 24 h; one hour is what the docs use. */
const JWT_TTL_SECONDS = 3600;
const JWT_REFRESH_MARGIN_SECONDS = 120;

function b64url(input: string | Buffer): string {
	return Buffer.from(input).toString("base64url");
}

export function createAppJwt(opts: {
	appId: string;
	privateKey: string | KeyObject;
	now?: Date;
	ttlSeconds?: number;
}): { token: string; expiresAt: number } {
	const ttl = Math.min(opts.ttlSeconds ?? JWT_TTL_SECONDS, 86_400);
	const iat = Math.floor((opts.now ?? new Date()).getTime() / 1000);
	const exp = iat + ttl;
	const header = { typ: "JWT", alg: "RS256", kid: opts.appId };
	const payload = { iss: JWT_ISS, aud: JWT_AUD, iat, exp };
	const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
	const signature = cryptoSign(
		"RSA-SHA256",
		Buffer.from(signingInput),
		opts.privateKey,
	);
	return { token: `${signingInput}.${b64url(signature)}`, expiresAt: exp };
}

/** Signs once, reuses the token until two minutes before it expires. */
export class JwtSigner {
	readonly #appId: string;
	readonly #key: KeyObject;
	readonly #now: () => Date;
	#cached: { token: string; expiresAt: number } | null = null;

	constructor(
		appId: string,
		privateKeyPem: string,
		now: () => Date = () => new Date(),
	) {
		this.#appId = appId;
		this.#now = now;
		try {
			this.#key = createPrivateKey(privateKeyPem);
		} catch (cause) {
			throw new BankError(
				"config",
				"ENABLE_BANKING private key is not a valid PEM",
				{ cause },
			);
		}
	}

	token(): string {
		const nowS = Math.floor(this.#now().getTime() / 1000);
		if (
			!this.#cached ||
			this.#cached.expiresAt - JWT_REFRESH_MARGIN_SECONDS <= nowS
		) {
			this.#cached = createAppJwt({
				appId: this.#appId,
				privateKey: this.#key,
				now: this.#now(),
			});
		}
		return this.#cached.token;
	}
}

// ---------------------------------------------------------------- PSD2 unattended access budget

/** PSD2 RTS art. 36(5)(b): at most 4 unattended accesses per account per 24 h. */
export const UNATTENDED_SYNCS_PER_DAY = 4;
const DAY_MS = 86_400_000;

export interface SyncBudget {
	used: number;
	remaining: number;
	/** ISO instant when the next unattended sync becomes possible, null if one is possible now. */
	nextAllowedAt: string | null;
}

/** Counts the background syncs of the last rolling 24 h. Attended syncs should not be passed in. */
export function syncBudget(
	lastSyncs: readonly (string | Date)[],
	now: Date = new Date(),
	maxPerDay: number = UNATTENDED_SYNCS_PER_DAY,
): SyncBudget {
	const t = now.getTime();
	const recent = lastSyncs
		.map((s) => (s instanceof Date ? s.getTime() : Date.parse(s)))
		.filter((ms) => Number.isFinite(ms) && ms > t - DAY_MS && ms <= t)
		.sort((a, b) => a - b);
	const remaining = Math.max(0, maxPerDay - recent.length);
	if (remaining > 0)
		return { used: recent.length, remaining, nextAllowedAt: null };
	const oldestCounted = recent[recent.length - maxPerDay] ?? t;
	return {
		used: recent.length,
		remaining,
		nextAllowedAt: new Date(oldestCounted + DAY_MS).toISOString(),
	};
}

export function canSyncNow(
	lastSyncs: readonly (string | Date)[],
	now: Date = new Date(),
	maxPerDay: number = UNATTENDED_SYNCS_PER_DAY,
): boolean {
	return syncBudget(lastSyncs, now, maxPerDay).remaining > 0;
}

// ---------------------------------------------------------------- mapping helpers

/** "12.3" -> 1230, "-0.5" -> -50; "500" yen -> 500. Exact decimal parsing, no floats. */
export function parseAmountToCents(amount: string, currency: string): number {
	const s = amount.trim().replace(",", ".");
	const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(s);
	// the text itself stays out of the message, which goes to the log
	if (!m) throw new BankError("aspsp", "The bank sent an unreadable amount");
	const [, sign, whole = "0", frac = ""] = m;
	const digits = currencyDigits(currency);
	const cents =
		Number(whole) * 10 ** digits +
		Number(frac.padEnd(digits, "0").slice(0, digits)) +
		(Number(frac[digits] ?? "0") >= 5 ? 1 : 0);
	return sign === "-" ? -cents : cents;
}

/** The amount of a line, or null when it cannot be read. */
function amountOf(a: EbAmount | null | undefined): number | null {
	try {
		return a ? parseAmountToCents(a.amount, a.currency) : null;
	} catch {
		return null;
	}
}

export function maskIban(iban: string | null | undefined): string | null {
	if (!iban) return null;
	const s = iban.replace(/\s+/g, "").toUpperCase();
	if (s.length < 8) return null;
	return `${s.slice(0, 4)} **** **** **** ${s.slice(-4)}`;
}

function sha(s: string, len = 16): string {
	return createHash("sha256").update(s).digest("hex").slice(0, len);
}

/** Survives re-consent: derived from the IBAN (or the bank's identification hash), not the session uid. */
export function stableAccountId(acc: EbSessionAccount): string {
	const basis =
		acc.account_id?.iban?.replace(/\s+/g, "").toUpperCase() ??
		acc.identification_hash ??
		acc.account_id?.other?.identification ??
		acc.uid;
	return `eb_${sha(basis)}`;
}

/** The same IBAN gives the same text, and the text gives nobody the IBAN: `secret` is the private key of the
 * application, which never leaves the server. */
export function ibanHash(
	iban: string | null | undefined,
	secret: string,
): string | null {
	const s = iban?.replace(/\s+/g, "").toUpperCase();
	return s
		? createHmac("sha256", secret).update(`iban|${s}`).digest("base64url")
		: null;
}

function accountType(acc: EbSessionAccount): AccountType {
	const t = (acc.cash_account_type ?? "").toUpperCase();
	if (t === "SVGS" || t === "MOMA" || t === "ONDP") return "savings";
	const label =
		`${acc.name ?? ""} ${acc.product ?? ""} ${acc.details ?? ""}`.toLowerCase();
	if (/pocket|vault|coffre/.test(label)) return "pocket";
	return "current";
}

/** `currency`: the person's, for an account the bank gives none for. `secret`: see ibanHash. */
export function mapSessionAccount(
	acc: EbSessionAccount,
	currency: string,
	secret: string,
): StoredAccount {
	// XXX: no currency, or several
	const own = acc.currency && acc.currency !== "XXX" ? acc.currency : currency;
	return {
		id: stableAccountId(acc),
		uid: acc.uid,
		name: acc.name || acc.product || acc.details || `Account ${own}`,
		iban: maskIban(acc.account_id?.iban),
		ibanHash: ibanHash(acc.account_id?.iban, secret),
		currency: own,
		type: accountType(acc),
	};
}

const BOOKED_PRIORITY = [
	"CLBD",
	"ITBD",
	"OPBD",
	"PRCD",
	"VALU",
	"INFO",
	"OTHR",
];
const AVAILABLE_PRIORITY = ["ITAV", "CLAV", "XPCD", "OPAV", "FWAV"];

/** One booked and one available balance at most, picking the most current type the bank gives. */
export function mapBalances(
	raw: readonly EbBalance[],
	accountId: string,
	today: string,
): Balance[] {
	const out: Balance[] = [];
	const pick = (priority: string[], kind: BalanceKind) => {
		for (const type of priority) {
			const b = raw.find((x) => x.balance_type?.toUpperCase() === type);
			if (!b) continue;
			out.push({
				accountId,
				amountCents: parseAmountToCents(
					b.balance_amount.amount,
					b.balance_amount.currency,
				),
				currency: b.balance_amount.currency,
				asOf: b.reference_date ?? b.last_change_date_time ?? today,
				kind,
			});
			return;
		}
	};
	pick(BOOKED_PRIORITY, "booked");
	pick(AVAILABLE_PRIORITY, "available");
	// Unknown types only: expose the first one as booked rather than nothing.
	if (out.length === 0 && raw[0]) {
		out.push({
			accountId,
			amountCents: parseAmountToCents(
				raw[0].balance_amount.amount,
				raw[0].balance_amount.currency,
			),
			currency: raw[0].balance_amount.currency,
			asOf: raw[0].reference_date ?? today,
			kind: "booked",
		});
	}
	return out;
}

/** The other ways Revolut writes a move between one's own pockets. */
const INTERNAL_RE =
	/\b(to|from) pocket\b|\bvault\b|\bpocket (withdrawal|top[- ]?up)\b|\bexchanged to\b|\btransfer (to|from) [a-z]{3} (main|account)\b/i;

/** A card refund line ("Refund from apple.com/bill"). */
export const REFUND_RE = /^\s*refund\b/i;

export interface MapContext {
	accountId: string;
	/** Whether an IBAN is one of the person's own accounts: a transfer to or from it is internal. */
	isOwnIban?: (iban: string) => boolean;
	/** The person's names as banks print them: a transfer to one of them goes to an account of theirs that
	 * is not connected here. */
	ownerNames?: readonly string[];
	/** The bank prints its pockets the way pockets.ts reads them (hasPockets). */
	pockets?: boolean;
}

/**
 * Maps one Enable Banking transaction. Returns null for cancelled or rejected entries, "unreadable" for
 * one without a day or an amount.
 * Ids: entry_reference when the bank gives one, else a content
 * hash plus an occurrence index for identical same-day lines. Pending lines may get a new id once
 * booked: the sync should replace the pending lines of the window on every run.
 */
export function mapTransaction(
	t: EbTransaction,
	ctx: MapContext,
	occurrence = 0,
): BankTransaction | null | "unreadable" {
	const status = (t.status ?? "BOOK").toUpperCase();
	if (status === "CNCL" || status === "RJCT") return null;

	const bookingDate = (
		t.booking_date ??
		t.transaction_date ??
		t.value_date ??
		""
	).slice(0, 10);
	const currency = t.transaction_amount?.currency;
	const cents = amountOf(t.transaction_amount);
	if (!isIsoDay(bookingDate) || !currency || cents === null)
		return "unreadable";
	const abs = Math.abs(cents);
	const amountCents = t.credit_debit_indicator === "DBIT" ? -abs : abs;
	const out = amountCents < 0;
	const party = out ? t.creditor : t.debtor;
	const partyAccount = out ? t.creditor_account : t.debtor_account;
	const counterparty = party?.name?.trim() || null;

	const valueDate = t.value_date?.slice(0, 10) || bookingDate;

	const remittance = (t.remittance_information ?? [])
		.map((s) => s.trim())
		.filter(Boolean)
		.join(" ");
	const description =
		remittance ||
		counterparty ||
		t.note?.trim() ||
		t.bank_transaction_code?.description?.trim() ||
		(out ? "Debit" : "Credit");

	const partyIban = partyAccount?.iban;
	const ownerNames = (ctx.ownerNames ?? [])
		.map((n) => n.trim().toLowerCase())
		.filter(Boolean);
	// a bank can print the cardholder as the party of a card refund ("Refund from apple.com/bill", their own
	// name): money back from a merchant, never a transfer between their accounts
	const refund = amountCents > 0 && REFUND_RE.test(description);
	const pocketMove =
		ctx.pockets === true &&
		isPocketMove({ description, counterparty, amountCents, currency });
	const internalTransfer =
		pocketMove ||
		(ctx.pockets === true && INTERNAL_RE.test(description)) ||
		(!!partyIban && ctx.isOwnIban?.(partyIban) === true) ||
		(counterparty !== null &&
			!refund &&
			!t.merchant_category_code &&
			ownerNames.includes(counterparty.toLowerCase()));

	const ref = t.entry_reference || t.transaction_id;
	const id = ref
		? `eb_${sha(`${ctx.accountId}|${ref}`, 24)}`
		: `eb_${sha(`${ctx.accountId}|${bookingDate}|${amountCents}|${currency}|${description}|${counterparty ?? ""}|${occurrence}`, 24)}`;

	const mcc = t.merchant_category_code?.trim() || undefined;
	return {
		id,
		accountId: ctx.accountId,
		bookingDate,
		valueDate,
		amountCents,
		currency,
		description,
		counterparty,
		merchant: pocketMove
			? POCKET_MERCHANT
			: cleanMerchant(counterparty && mcc ? counterparty : description),
		...(mcc ? { mcc } : {}),
		status:
			status === "PDNG" || status === "HOLD" || status === "SCHD"
				? "pending"
				: "booked",
		internalTransfer,
	};
}

/** Maps a page set, numbering identical reference-less lines so their hash ids stay distinct and stable.
 * `unreadable`: how many lines came without a day or an amount. They are left out, never guessed. */
export function mapTransactions(
	raw: readonly EbTransaction[],
	ctx: MapContext,
): { lines: BankTransaction[]; unreadable: number } {
	const seen = new Map<string, number>();
	const lines: BankTransaction[] = [];
	let unreadable = 0;
	for (const t of raw) {
		let occurrence = 0;
		if (!t.entry_reference && !t.transaction_id) {
			const k = JSON.stringify([
				t.booking_date ?? t.transaction_date,
				t.transaction_amount,
				t.credit_debit_indicator,
				t.remittance_information,
				t.creditor?.name,
				t.debtor?.name,
			]);
			occurrence = seen.get(k) ?? 0;
			seen.set(k, occurrence + 1);
		}
		const m = mapTransaction(t, ctx, occurrence);
		if (m === "unreadable") unreadable++;
		else if (m) lines.push(m);
	}
	return { lines, unreadable };
}

// ---------------------------------------------------------------- client

export interface EnableBankingConfig {
	appId: string;
	privateKeyPem: string;
	sessionStore: SessionStore;
	apiUrl?: string;
	/** the bank as Enable Banking names it, and its country (ISO 3166) */
	bankName?: string;
	bankCountry?: string;
	/** the language of the authorisation pages (ISO 639), and the currency of an account that says none */
	language?: string;
	currency?: string;
	psuType?: "personal" | "business";
	consentDays?: number;
	/** Days before validUntil at which consent() reports "expiring". */
	expiringDays?: number;
	ownerNames?: string[];
	fetch?: typeof fetch;
	now?: () => Date;
	sleep?: (ms: number) => Promise<void>;
	/** Retries for 429 (aggregator side) and transient 5xx or network errors. */
	maxRetries?: number;
	/** Longer Retry-After than this fails fast with rate_limited instead of waiting. */
	maxRetryWaitMs?: number;
	maxPages?: number;
	/** Per request (headers and body), ms: a hung bank call fails as a network error and is retried. */
	timeoutMs?: number;
}

type Env = Record<string, string | undefined>;

export function loadEnableBankingConfig(
	env: Env,
	deps: Omit<EnableBankingConfig, "appId" | "privateKeyPem">,
): EnableBankingConfig {
	const appId = env.ENABLE_BANKING_APP_ID?.trim();
	if (!appId) throw new BankError("config", "ENABLE_BANKING_APP_ID is not set");
	let pem = env.ENABLE_BANKING_PRIVATE_KEY?.trim();
	let path = env.ENABLE_BANKING_PRIVATE_KEY_PATH?.trim();
	if (pem && !pem.includes("-----BEGIN")) {
		path ??= pem; // a path given in the PEM variable
		pem = undefined;
	}
	if (!pem && path) {
		try {
			pem = readFileSync(path, "utf8");
		} catch (cause) {
			throw new BankError(
				"config",
				`Cannot read ENABLE_BANKING_PRIVATE_KEY_PATH (${path})`,
				{ cause },
			);
		}
	}
	if (!pem)
		throw new BankError(
			"config",
			"Set ENABLE_BANKING_PRIVATE_KEY or ENABLE_BANKING_PRIVATE_KEY_PATH",
		);
	const consentDays = Number(env.ENABLE_BANKING_CONSENT_DAYS);
	return {
		...deps,
		appId,
		// a wrong one is refused where it is first used (JwtSigner), with the same words
		privateKeyPem: tidyPem(pem) ?? pem,
		apiUrl: env.ENABLE_BANKING_API_URL?.trim() || deps.apiUrl,
		bankName: env.BANK_NAME?.trim() || deps.bankName,
		bankCountry: (env.BANK_COUNTRY?.trim() || deps.bankCountry)?.toUpperCase(),
		consentDays:
			Number.isFinite(consentDays) && consentDays > 0
				? consentDays
				: deps.consentDays,
	};
}

const SESSION_ERRORS = new Set([
	"EXPIRED_SESSION",
	"REVOKED_SESSION",
	"CLOSED_SESSION",
	"SESSION_DOES_NOT_EXIST",
	"ASPSP_PSU_ACTION_REQUIRED",
	"WRONG_SESSION_STATUS",
]);
const TRANSIENT_STATUS = new Set([408, 500, 502, 503, 504]);

function parseRetryAfter(header: string | null, now: Date): number | undefined {
	if (!header) return undefined;
	const n = Number(header);
	if (Number.isFinite(n)) return Math.max(0, Math.ceil(n));
	const at = Date.parse(header);
	return Number.isNaN(at)
		? undefined
		: Math.max(0, Math.ceil((at - now.getTime()) / 1000));
}

interface RequestOptions {
	query?: Record<string, string | undefined>;
	body?: unknown;
	psu?: PsuContext;
	/** Marks the stored session expired on session errors. */
	sessionCall?: boolean;
}

/** What to do when the bank is not one of the list: the names that look like it, else the first ones. */
function unknownBank(name: string, country: string, names: string[]): string {
	const words = name
		.toLowerCase()
		.split(/\s+/)
		.filter((w) => w.length > 2);
	const near = names.filter((n) =>
		words.some((w) => n.toLowerCase().includes(w)),
	);
	const list = near.length ? near : names;
	const some = list.slice(0, 20).join(", ");
	const where = country || "that country (set BANK_COUNTRY)";
	return [
		name
			? `Enable Banking has no bank called "${name}" in ${where}.`
			: "Set BANK_NAME to your bank, as Enable Banking names it.",
		some &&
			`In ${where} it has ${some}${list.length > 20 ? `, and ${list.length - 20} more` : ""}.`,
	]
		.filter(Boolean)
		.join(" ");
}

type ResolvedConfig = Required<EnableBankingConfig>;

export class EnableBankingClient implements BankProvider {
	readonly id = "enablebanking" as const;
	readonly #cfg: ResolvedConfig;
	readonly #jwt: JwtSigner;
	/** what the IBANs are hashed with: the private key, written the same way however it was given */
	readonly #secret: string;

	constructor(cfg: EnableBankingConfig) {
		this.#cfg = {
			appId: cfg.appId,
			privateKeyPem: cfg.privateKeyPem,
			sessionStore: cfg.sessionStore,
			apiUrl: (cfg.apiUrl ?? "https://api.enablebanking.com").replace(
				/\/+$/,
				"",
			),
			bankName: cfg.bankName ?? "",
			bankCountry: cfg.bankCountry ?? "",
			language: cfg.language ?? "en",
			currency: cfg.currency ?? "EUR",
			psuType: cfg.psuType ?? "personal",
			consentDays: cfg.consentDays ?? 180,
			expiringDays: cfg.expiringDays ?? 7,
			ownerNames: cfg.ownerNames ?? [],
			fetch: cfg.fetch ?? globalThis.fetch.bind(globalThis),
			now: cfg.now ?? (() => new Date()),
			sleep: cfg.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
			maxRetries: cfg.maxRetries ?? 3,
			maxRetryWaitMs: cfg.maxRetryWaitMs ?? 30_000,
			maxPages: cfg.maxPages ?? 500,
			timeoutMs: cfg.timeoutMs ?? 30_000,
		};
		this.#jwt = new JwtSigner(cfg.appId, cfg.privateKeyPem, this.#cfg.now);
		this.#secret = createPrivateKey(cfg.privateKeyPem)
			.export({ type: "pkcs8", format: "pem" })
			.toString();
	}

	// ------------------------------------------------------------ HTTP

	async #request<T>(
		method: "GET" | "POST" | "DELETE",
		path: string,
		opts: RequestOptions = {},
	): Promise<T> {
		const url = new URL(this.#cfg.apiUrl + path);
		for (const [k, v] of Object.entries(opts.query ?? {}))
			if (v !== undefined && v !== "") url.searchParams.set(k, v);

		for (let attempt = 0; ; attempt++) {
			const headers: Record<string, string> = {
				Authorization: `Bearer ${this.#jwt.token()}`,
				Accept: "application/json",
			};
			if (opts.body !== undefined) headers["Content-Type"] = "application/json";
			if (opts.psu) {
				headers["Psu-Ip-Address"] = opts.psu.ipAddress;
				if (opts.psu.userAgent) headers["Psu-User-Agent"] = opts.psu.userAgent;
			}

			let res: Response;
			// covers the body too: res.json() below aborts with the same signal
			const signal = AbortSignal.timeout(this.#cfg.timeoutMs);
			try {
				res = await this.#cfg.fetch(url, {
					method,
					headers,
					body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
					signal,
				});
			} catch (cause) {
				if (attempt < this.#cfg.maxRetries) {
					await this.#cfg.sleep(500 * 2 ** attempt);
					continue;
				}
				throw new BankError(
					"network",
					`Enable Banking unreachable (${method} ${path})`,
					{ cause },
				);
			}

			if (res.ok) {
				try {
					return (await res.json()) as T;
				} catch (cause) {
					// the body timed out or broke off: same as a network error
					if (attempt < this.#cfg.maxRetries) {
						await this.#cfg.sleep(500 * 2 ** attempt);
						continue;
					}
					throw new BankError(
						"network",
						`Enable Banking response cut off (${method} ${path})`,
						{ cause },
					);
				}
			}

			const body = (await res.json().catch(() => ({}))) as EbErrorBody;
			const providerCode = body.error;
			const message =
				`Enable Banking ${res.status} ${providerCode ?? ""} on ${method} ${path}: ${body.message ?? res.statusText}`.replace(
					/\s+/g,
					" ",
				);
			const retryAfter = parseRetryAfter(
				res.headers.get("retry-after"),
				this.#cfg.now(),
			);

			if (res.status === 429) {
				// The bank's own daily quota: waiting seconds will not help, report it.
				if (providerCode === "ASPSP_RATE_LIMIT_EXCEEDED")
					throw new BankError("rate_limited", message, {
						status: 429,
						retryAfterSeconds: retryAfter,
						providerCode,
					});
				const waitMs = (retryAfter ?? 2 ** attempt) * 1000;
				if (
					attempt < this.#cfg.maxRetries &&
					waitMs <= this.#cfg.maxRetryWaitMs
				) {
					await this.#cfg.sleep(waitMs);
					continue;
				}
				throw new BankError("rate_limited", message, {
					status: 429,
					retryAfterSeconds: retryAfter,
					providerCode,
				});
			}

			if (providerCode && SESSION_ERRORS.has(providerCode)) {
				if (opts.sessionCall) await this.#markExpired();
				throw new BankError("consent_expired", message, {
					status: res.status,
					providerCode,
				});
			}

			if (
				(TRANSIENT_STATUS.has(res.status) ||
					providerCode === "ASPSP_TIMEOUT") &&
				attempt < this.#cfg.maxRetries
			) {
				await this.#cfg.sleep((retryAfter ?? 2 ** attempt) * 1000);
				continue;
			}

			const code =
				res.status === 401 || res.status === 403
					? "auth"
					: res.status === 404
						? "not_found"
						: res.status === 400 || res.status === 422
							? "bad_request"
							: "aspsp";
			throw new BankError(code, message, {
				status: res.status,
				providerCode,
				retryAfterSeconds: retryAfter,
			});
		}
	}

	async #markExpired() {
		const s = await this.#cfg.sessionStore.load();
		if (s && s.status !== "expired")
			await this.#cfg.sessionStore.save({ ...s, status: "expired" });
	}

	async #session(): Promise<StoredSession> {
		const s = await this.#cfg.sessionStore.load();
		if (!s)
			throw new BankError(
				"consent_expired",
				"No bank session: connect the bank first",
			);
		if (
			s.status === "expired" ||
			Date.parse(s.validUntil) <= this.#cfg.now().getTime()
		) {
			await this.#markExpired();
			throw new BankError(
				"consent_expired",
				`Bank consent expired on ${s.validUntil}`,
			);
		}
		return s;
	}

	async #account(accountId: string): Promise<StoredAccount> {
		const s = await this.#session();
		const acc = s.accounts.find(
			(a) => a.id === accountId || a.uid === accountId,
		);
		if (!acc) throw new BankError("not_found", `Unknown account ${accountId}`);
		return acc;
	}

	// ------------------------------------------------------------ raw endpoints

	async listAspsps(
		country = this.#cfg.bankCountry,
		psuType = this.#cfg.psuType,
	): Promise<EbAspsp[]> {
		const r = await this.#request<{ aspsps: EbAspsp[] }>("GET", "/aspsps", {
			query: { country, psu_type: psuType },
		});
		return r.aspsps;
	}

	async getSessionRaw(sessionId: string): Promise<unknown> {
		return this.#request("GET", `/sessions/${encodeURIComponent(sessionId)}`, {
			sessionCall: true,
		});
	}

	async deleteSession(sessionId: string): Promise<void> {
		await this.#request("DELETE", `/sessions/${encodeURIComponent(sessionId)}`);
	}

	/** Follows continuation_key until the bank says there is nothing left. */
	async fetchTransactionsRaw(
		uid: string,
		opts: {
			from?: string;
			to?: string;
			strategy?: "default" | "longest";
			psu?: PsuContext;
		},
	): Promise<EbTransaction[]> {
		const all: EbTransaction[] = [];
		const seenKeys = new Set<string>();
		let key: string | undefined;
		for (let page = 0; page < this.#cfg.maxPages; page++) {
			const r = await this.#request<EbTransactionsPage>(
				"GET",
				`/accounts/${encodeURIComponent(uid)}/transactions`,
				{
					query: {
						date_from: opts.from,
						date_to: opts.strategy === "longest" ? undefined : opts.to,
						strategy:
							opts.strategy && opts.strategy !== "default"
								? opts.strategy
								: undefined,
						continuation_key: key,
					},
					psu: opts.psu,
					sessionCall: true,
				},
			);
			all.push(...(r.transactions ?? []));
			const next = r.continuation_key || undefined;
			if (!next) return all;
			if (seenKeys.has(next))
				throw new BankError(
					"aspsp",
					"Enable Banking returned the same continuation_key twice",
				);
			seenKeys.add(next);
			key = next;
		}
		throw new BankError(
			"aspsp",
			`More than ${this.#cfg.maxPages} transaction pages, stopping`,
		);
	}

	// ------------------------------------------------------------ BankProvider

	async listAccounts(): Promise<BankAccount[]> {
		const s = await this.#session();
		return s.accounts.map((a) => ({
			id: a.id,
			provider: "enablebanking",
			name: a.name,
			iban: a.iban,
			currency: a.currency,
			type: a.type,
		}));
	}

	async getBalances(
		accountId: string,
		opts: { psu?: PsuContext } = {},
	): Promise<Balance[]> {
		const acc = await this.#account(accountId);
		const r = await this.#request<{ balances: EbBalance[] }>(
			"GET",
			`/accounts/${encodeURIComponent(acc.uid)}/balances`,
			{
				psu: opts.psu,
				sessionCall: true,
			},
		);
		// an account in several currencies gives one of each
		const all = r.balances ?? [];
		const own = all.filter((b) => b.balance_amount.currency === acc.currency);
		return mapBalances(
			own.length ? own : all,
			acc.id,
			toIsoDay(this.#cfg.now()),
		);
	}

	async getTransactions(
		accountId: string,
		range: DateRange & {
			strategy?: "default" | "longest";
			psu?: PsuContext;
		},
	): Promise<BankTransaction[]> {
		if (!isIsoDay(range.from) || !isIsoDay(range.to))
			throw new BankError("bad_request", "from and to must be YYYY-MM-DD");
		if (range.from > range.to)
			throw new BankError("bad_request", "from must be on or before to");
		const today = toIsoDay(this.#cfg.now());
		if (range.from > today) return [];
		const acc = await this.#account(accountId);
		const session = await this.#session();
		const own = new Set(
			session.accounts.map((a) => a.ibanHash).filter((h) => h !== null),
		);
		const raw = await this.fetchTransactionsRaw(acc.uid, {
			from: range.from,
			to: range.to > today ? today : range.to,
			strategy: range.strategy,
			psu: range.psu,
		});
		const { lines, unreadable } = mapTransactions(raw, {
			accountId: acc.id,
			isOwnIban: (iban) => own.has(ibanHash(iban, this.#secret) as string),
			ownerNames: this.#cfg.ownerNames,
			pockets: hasPockets(session.aspsp.name),
		});
		if (unreadable)
			console.warn(
				`[bank] ${unreadable} of ${raw.length} lines left out: no day or no amount`,
			);
		return lines;
	}

	async consent(): Promise<Consent> {
		const s = await this.#cfg.sessionStore.load();
		if (!s) return { status: "none", validUntil: null, aspsp: null };
		const left = Date.parse(s.validUntil) - this.#cfg.now().getTime();
		const status =
			s.status === "expired" || left <= 0
				? "expired"
				: left < this.#cfg.expiringDays * DAY_MS
					? "expiring"
					: "active";
		return { status, validUntil: s.validUntil, aspsp: s.aspsp };
	}

	async startAuth(opts: {
		redirectUrl: string;
		state: string;
		psu?: PsuContext;
	}): Promise<{ url: string; authorizationId: string }> {
		let days = this.#cfg.consentDays;
		let name = this.#cfg.bankName;
		try {
			const banks = await this.listAspsps();
			const bank = banks.find(
				(a) => a.name.toLowerCase() === name.toLowerCase(),
			);
			if (!bank)
				throw new BankError(
					"config",
					unknownBank(
						name,
						this.#cfg.bankCountry,
						banks.map((b) => b.name),
					),
				);
			name = bank.name;
			if (bank.maximum_consent_validity)
				days = Math.min(
					days,
					Math.floor(bank.maximum_consent_validity / 86_400),
				);
		} catch (e) {
			if (e instanceof BankError && e.code === "config") throw e;
			// The list is a nicety for the clamp; the auth call itself will report real problems.
		}
		if (!name)
			throw new BankError("config", unknownBank("", this.#cfg.bankCountry, []));
		const validUntil = new Date(
			this.#cfg.now().getTime() + days * DAY_MS,
		).toISOString();
		const r = await this.#request<EbAuthResponse>("POST", "/auth", {
			body: {
				access: { valid_until: validUntil },
				aspsp: { name, country: this.#cfg.bankCountry },
				state: opts.state,
				redirect_url: opts.redirectUrl,
				psu_type: this.#cfg.psuType,
				language: this.#cfg.language,
			},
			psu: opts.psu,
		});
		return { url: r.url, authorizationId: r.authorization_id };
	}

	async completeAuth(opts: {
		code: string;
		psu?: PsuContext;
	}): Promise<Consent> {
		const r = await this.#request<EbSessionResponse>("POST", "/sessions", {
			body: { code: opts.code },
			psu: opts.psu,
		});
		const previous = await this.#cfg.sessionStore.load();
		const session: StoredSession = {
			sessionId: r.session_id,
			aspsp: r.aspsp,
			validUntil: r.access.valid_until,
			accounts: (r.accounts ?? []).map((a) =>
				mapSessionAccount(a, this.#cfg.currency, this.#secret),
			),
			createdAt: this.#cfg.now().toISOString(),
			status: "active",
		};
		await this.#cfg.sessionStore.save(session);
		// Close the replaced session so only one consent stays open at the bank. Best effort.
		if (previous && previous.sessionId !== session.sessionId)
			await this.deleteSession(previous.sessionId).catch(() => {});
		return this.consent();
	}
}
