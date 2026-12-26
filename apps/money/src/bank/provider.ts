// The one interface the app talks to, and the factory that picks the demo or Enable Banking from the
// environment: the demo until an Enable Banking application is there (BANK_PROVIDER forces one of them).
//   BANK_MOCK_SEED, BANK_MOCK_CONSENT=active|expiring|expired|none to try the reconnect flows
//   BANK_OWNER_NAMES=comma separated names, to spot transfers to the person's own accounts elsewhere
//   Enable Banking variables: see the header of enable-banking.ts

import {
	EnableBankingClient,
	loadEnableBankingConfig,
	MemorySessionStore,
	type SessionStore,
} from "./enable-banking";
import { type DemoLife, MockBankProvider } from "./mock";
import {
	type Balance,
	type BankAccount,
	BankError,
	type BankTransaction,
	type Consent,
	type DateRange,
	type ProviderId,
	type PsuContext,
} from "./types";

export type {
	SessionStore,
	StoredAccount,
	StoredSession,
} from "./enable-banking";

export interface BankProvider {
	readonly id: ProviderId;
	listAccounts(): Promise<BankAccount[]>;
	/** Booked and available balances (one of each at most). */
	getBalances(
		accountId: string,
		opts?: { psu?: PsuContext },
	): Promise<Balance[]>;
	/** Inclusive YYYY-MM-DD range, booked and pending lines. */
	getTransactions(
		accountId: string,
		range: DateRange & { psu?: PsuContext },
	): Promise<BankTransaction[]>;
	/** Cheap, local: reads the stored session, never calls the bank. */
	consent(): Promise<Consent>;
	/** Returns the bank authorisation URL to redirect the user to. */
	startAuth(opts: {
		redirectUrl: string;
		state: string;
		psu?: PsuContext;
	}): Promise<{ url: string }>;
	/** Exchanges the ?code from the callback for a session and stores it. */
	completeAuth(opts: { code: string; psu?: PsuContext }): Promise<Consent>;
}

export interface ProviderDeps {
	/** Required in production for enablebanking: the Postgres backed store. */
	sessionStore?: SessionStore;
	fetch?: typeof fetch;
	now?: () => Date;
	/** the demo bank: whose life it tells (mock.ts) */
	life?: DemoLife;
	/** what the person's profile says: the country of their bank unless BANK_COUNTRY says another, the
	 * language of its pages, the currency of an account that names none, the name on their accounts */
	person?: {
		country?: string;
		language?: string;
		currency?: string;
		names?: string[];
	};
}

type Env = Record<string, string | undefined>;

/** Which one the environment asks for. */
export function providerKindOf(env: Env): ProviderId {
	const asked = env.BANK_PROVIDER?.trim().toLowerCase();
	if (!asked) return env.ENABLE_BANKING_APP_ID ? "enablebanking" : "mock";
	if (asked === "mock") return "mock";
	if (/^enable[-_]?banking$/.test(asked)) return "enablebanking";
	throw new BankError(
		"config",
		`Unknown BANK_PROVIDER "${env.BANK_PROVIDER}" (expected mock or enablebanking)`,
	);
}

export function createProvider(
	env: Env,
	deps: ProviderDeps = {},
): BankProvider {
	if (providerKindOf(env) === "mock") {
		const c = env.BANK_MOCK_CONSENT;
		const consent =
			c === "expiring" || c === "expired" || c === "none" ? c : "active";
		return new MockBankProvider({
			seed: env.BANK_MOCK_SEED || undefined,
			now: deps.now,
			life: deps.life,
			consent,
		});
	}
	const named = env.BANK_OWNER_NAMES?.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	const cfg = loadEnableBankingConfig(env, {
		sessionStore: deps.sessionStore ?? new MemorySessionStore(),
		fetch: deps.fetch,
		now: deps.now,
		ownerNames: named?.length ? named : deps.person?.names,
		bankCountry: deps.person?.country,
		language: deps.person?.language,
		currency: deps.person?.currency,
	});
	if (!deps.sessionStore)
		console.warn(
			"[bank] enablebanking without a SessionStore: using memory, the consent is lost on restart",
		);
	return new EnableBankingClient(cfg);
}
