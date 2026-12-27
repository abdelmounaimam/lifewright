// The bank provider of a person: the demo until an Enable Banking application is there (src/bank/provider.ts).
// The Enable Banking session lives in fin_bank_sessions (one row per owner, the SessionStore). In demo
// mode the same row holds a simulated session, so "Reconnect" and an expired consent can be tried.

import { dayIn } from "@lifewright/app/dates";
import { and, desc, eq, ne } from "drizzle-orm";

import { DEMO_BANK, type DemoLife, steadyLife } from "#/bank/mock";
import {
	type BankProvider,
	createProvider,
	providerKindOf,
	type SessionStore,
	type StoredSession,
} from "#/bank/provider";
import {
	BankError,
	type Consent,
	type ProviderId,
	type ProviderKind,
} from "#/bank/types";
import {
	finAccounts,
	finBankSessions,
	finSettings,
	finSyncRuns,
} from "#/db/schema";
import { appEnv } from "#/env.server";
import type { Settings } from "#/finance/contract";
import { demoPay, factsOf, startingPlans } from "#/finance/defaults";

import type { Me } from "./me";
import { DAY_MS } from "./util";

type Env = Record<string, string | undefined>;

export const providerKind = (env: Env = appEnv.raw()): ProviderKind =>
	providerKindOf(env);

/** The bank of one person. Someone who holds real lines stays on their bank, even where its keys are not
 * (brought back from a backup on another computer): the app then says what is missing. */
export async function providerKindFor(
	{ db, owner }: Pick<Me, "db" | "owner">,
	env: Env = appEnv.raw(),
): Promise<ProviderKind> {
	const kind = providerKind(env);
	if (kind === "enablebanking") return kind;
	const [real] = await db
		.select({ id: finAccounts.id })
		.from(finAccounts)
		.where(and(eq(finAccounts.owner, owner), ne(finAccounts.provider, "mock")))
		.limit(1);
	return real ? "enablebanking" : kind;
}

/** `provider`: only a session of that provider counts. The demo's simulated session, still in the row
 * when the real bank takes over, is no consent: it would read as connected with no account,
 * every sync would "succeed" empty, and the real authorisation would try to close it at the bank. */
export async function loadSession(
	{ db, owner }: Pick<Me, "db" | "owner">,
	provider?: ProviderKind,
): Promise<StoredSession | null> {
	const [row] = await db
		.select()
		.from(finBankSessions)
		.where(eq(finBankSessions.owner, owner));
	if (!row || (provider && row.provider !== provider)) return null;
	return (row.session as StoredSession | undefined) ?? null;
}

export async function saveSession(
	{ db, owner }: Pick<Me, "db" | "owner">,
	provider: ProviderId,
	session: StoredSession,
) {
	const now = new Date();
	await db
		.insert(finBankSessions)
		.values({ owner, provider, session, updatedAt: now })
		.onConflictDoUpdate({
			target: finBankSessions.owner,
			set: { provider, session, updatedAt: now },
		});
}

/** The bank SessionStore of one person, on Postgres. */
export function dbSessionStore(
	me: Pick<Me, "db" | "owner">,
	provider: ProviderId = "enablebanking",
): SessionStore {
	return {
		load: () => loadSession(me, provider),
		save: (s) => saveSession(me, provider, s),
		clear: async () => {
			await me.db
				.delete(finBankSessions)
				.where(eq(finBankSessions.owner, me.owner));
		},
	};
}

function consentOf(s: StoredSession, now: Date, expiringDays = 7): Consent {
	const left = Date.parse(s.validUntil) - now.getTime();
	const status =
		s.status === "expired" || left <= 0
			? "expired"
			: left < expiringDays * DAY_MS
				? "expiring"
				: "active";
	return { status, validUntil: s.validUntil, aspsp: s.aspsp };
}

export type ProviderOptions = { now?: () => Date; env?: Env };

/** BANK_OWNER_NAMES are the names of the owner of this copy (transfers to their own accounts elsewhere):
 * read on anyone else's lines they would hide real spending as internal transfers. */
export function providerEnvFor(me: Pick<Me, "isCopyOwner">, env: Env): Env {
	return me.isCopyOwner ? env : { ...env, BANK_OWNER_NAMES: undefined };
}

/** What the demo bank tells this person: their own answers, so the first screens already look like
 * theirs. The loan is paid back from the day the app started to follow it. */
export async function demoLife(
	me: Pick<Me, "db" | "owner" | "answers" | "subject">,
	today: string,
): Promise<DemoLife> {
	const { currency, country } = me.subject;
	const facts = factsOf(me.answers, currency);
	const payCents = facts.payCents ?? demoPay(currency);
	const [plan] = startingPlans({ ...facts, payCents }, today);
	const line = plan?.lines.find((l) => l.envelope === "housing");
	const [row] = await me.db
		.select({ value: finSettings.value })
		.from(finSettings)
		.where(eq(finSettings.owner, me.owner));
	const settings = row?.value as Settings | undefined;
	return steadyLife({
		currency,
		country,
		payCents,
		payRule: facts.payRule,
		housingCents: line?.amountCents ?? 0,
		savingCents: plan?.savingsTargetCents ?? 0,
		loan: facts.loan && {
			...facts.loan,
			startDay: settings?.loan.startDay ?? today,
		},
	});
}

/** The provider to sync `me` with. */
export async function providerFor(
	me: Me,
	opts: ProviderOptions = {},
): Promise<BankProvider> {
	const env = opts.env ?? appEnv.raw();
	const now = opts.now ?? (() => new Date());
	const kind = await providerKindFor(me, env);
	if (kind === "none") throw new BankError("config", bankMessage("none"));
	if (kind === "enablebanking") {
		if (!env.ENABLE_BANKING_APP_ID?.trim())
			throw new BankError("config", bankMessage("config"));
		const mine = { ...providerEnvFor(me, env), BANK_PROVIDER: "enablebanking" };
		return createProvider(mine, {
			sessionStore: dbSessionStore(me),
			now: opts.now,
			person: {
				country: me.subject.country,
				language: me.subject.language,
				currency: me.subject.currency,
				names: me.subject.name ? [me.subject.name] : [],
			},
		});
	}
	// demo: the stored simulated session wins over BANK_MOCK_CONSENT
	const stored = await loadSession(me, "mock");
	return createProvider(
		{
			...env,
			BANK_PROVIDER: "mock",
			...(stored ? { BANK_MOCK_CONSENT: consentOf(stored, now()).status } : {}),
		},
		{ now: opts.now, life: await demoLife(me, dayIn(me.timeZone, now())) },
	);
}

/** The consent to show: cheap, never calls the bank. */
export async function consentFor(
	me: Me,
	opts: ProviderOptions = {},
): Promise<Consent> {
	const env = opts.env ?? appEnv.raw();
	const now = (opts.now ?? (() => new Date()))();
	const kind = await providerKindFor(me, env);
	const stored = await loadSession(me, kind);
	if (stored) return consentOf(stored, now);
	if (kind !== "mock") return { status: "none", validUntil: null, aspsp: null };
	return (await providerFor(me, opts)).consent();
}

/** After a consent_expired error: the stored session says so too. */
export async function markConsentExpired(me: Pick<Me, "db" | "owner">) {
	const s = await loadSession(me, await providerKindFor(me));
	if (s && s.status !== "expired")
		await me.db
			.update(finBankSessions)
			.set({ session: { ...s, status: "expired" }, updatedAt: new Date() })
			.where(eq(finBankSessions.owner, me.owner));
}

/** Demo "Connect": a simulated 180-day consent. */
export async function simulateMockConsent(
	me: Pick<Me, "db" | "owner" | "subject">,
	now = new Date(),
) {
	await saveSession(me, "mock", {
		sessionId: `mock-${me.owner}`,
		aspsp: { name: DEMO_BANK, country: me.subject.country },
		validUntil: new Date(now.getTime() + 180 * DAY_MS).toISOString(),
		accounts: [],
		createdAt: now.toISOString(),
		status: "active",
	});
}

/** Why the last "Connect" did not reach the bank's page, until the next one does. In memory: it is only
 * read by the screen the person comes back to. */
const connectErrors = new Map<string, { message: string; at: string }>();

function connectMessage(err: unknown): string {
	if (err instanceof BankError && err.code === "config") return err.message;
	if (
		err instanceof BankError &&
		err.providerCode === "REDIRECT_URI_NOT_ALLOWED"
	)
		return "Enable Banking does not know the address of this app: in your application there, add it as a redirect address, followed by /api/bank/callback.";
	return "The bank did not answer. Try again in a few minutes.";
}

/** Keeps what to say about a connection that could not start; null once one did. A wrong setting says what
 * to change (which banks there are, which address is not allowed), anything else says the bank did not
 * answer. */
export function connectFailed(owner: string, err: unknown) {
	if (err === null) connectErrors.delete(owner);
	else
		connectErrors.set(owner, {
			message: connectMessage(err),
			at: new Date().toISOString(),
		});
}

/** What Settings says about the bank: the one the server is set up for, and why the last sync failed. */
export async function bankStatus(me: Me): Promise<{
	bank: string | null;
	lastError: { code: string; message: string; at: string } | null;
}> {
	const [last] = await me.db
		.select()
		.from(finSyncRuns)
		.where(eq(finSyncRuns.owner, me.owner))
		.orderBy(desc(finSyncRuns.startedAt))
		.limit(1);
	const connect = connectErrors.get(me.owner);
	return {
		bank:
			(await providerKindFor(me)) === "enablebanking"
				? appEnv.get("BANK_NAME") || null
				: null,
		lastError: connect
			? { code: "connect", ...connect }
			: last?.ok === false
				? {
						code: last.errorCode ?? "internal",
						message: bankMessage(last.errorCode ?? ""),
						at: (last.finishedAt ?? last.startedAt).toISOString(),
					}
				: null,
	};
}

/** Why a sync failed, for the person. */
export function bankMessage(code: string): string {
	if (code === "consent_expired")
		return "Your bank link has expired. Reconnect it in Settings.";
	if (code === "rate_limited")
		return "The bank allows 4 background syncs a day. Sync from the app, or try again later.";
	if (code === "none")
		return "No bank is connected here: the figures count what you told and wrote.";
	if (code === "busy") return "A sync is already running.";
	if (code === "config" || code === "auth")
		return "The keys of your bank link are missing here, or wrong. Ask your assistant to give them to this app, then connect.";
	return "The bank did not answer. The next try comes by itself.";
}
