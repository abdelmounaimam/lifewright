// The typed environment. The one module of the package that reads process.env; each app has one too,
// src/env.server.ts, which calls defineEnv with its own variables:
//
//   export const appEnv = defineEnv({ SYNC_TOKEN: z.string().optional() });
//   export const env = appEnv.get;   // env("SYNC_TOKEN"): string | undefined, env("DATABASE_POOL_MAX"): number
//
// Every read parses the variable again from the live environment: nothing is cached, so a test that
// sets process.env between cases sees its value, and production behaves exactly the same way (the
// environment does not change once the server runs). A variable that does not parse throws an error
// that names it, never its value; the boot plugin checks them all at start (assertValid), so a
// misconfigured deploy refuses to start instead of failing on first use.
//
// A schema refuses only what the code cannot work with: what may be missing is optional (the type says
// `| undefined`), and a default is applied here (the type then has no `| undefined`).

import { z } from "zod";

import {
	DEFAULT_GOOGLE_ISSUER,
	type GoogleMode,
	googleProblems,
	isIssuerUrl,
} from "./google/settings";

export type EnvShape = Record<string, z.ZodType>;

/** A typed reader of one variable: env("DATABASE_POOL_MAX") is a number, env("ACCESS_CODES") a string or undefined. */
export type EnvReader<S extends EnvShape> = <K extends keyof S & string>(
	key: K,
) => z.output<S[K]>;

export type EnvSource = () => Readonly<Record<string, string | undefined>>;

/** A rule across variables (one that a single schema cannot say), checked by assertValid. */
export type EnvRule = (read: EnvReader<PlatformEnvShape>) => string | null;

/** Text as it is set; absent when unset. For an app's own variables too. */
export const text = () => z.string().optional();
/** A number with its default: `Number(value ?? fallback)`. */
export const numberOr = (fallback: number) =>
	z
		.string()
		.optional()
		.transform((v) => Number(v ?? fallback));

/** The variables the platform itself reads. */
export const platformEnvShape = {
	/** "production" (Docker, lw), "development" (vite dev), unset under node --test */
	NODE_ENV: text(),
	/** set by node --test in every test process: the database is then in memory */
	NODE_TEST_CONTEXT: text(),
	/** "label:CODE,label2:CODE2"; unset while developing means "dev:dev" */
	ACCESS_CODES: text(),
	/** "label:<when>,...": whose code was renewed, written by `lw code --new`. What it says changes what a
	 * session is made with, so everything that was open before is closed, with a code or without one */
	ACCESS_RENEWED: text(),
	/** the HMAC key of the access cookie (16 characters or more), required but while developing */
	SESSION_SECRET: text(),
	/** the public origin; else https://RAILWAY_PUBLIC_DOMAIN; else the request's own origin */
	PUBLIC_URL: text(),
	RAILWAY_PUBLIC_DOMAIN: text(),
	/** local data folder (PGlite under DATA_DIR/pglite), default .data; ":memory:" for none */
	DATA_DIR: text(),
	/** Postgres; unset: PGlite */
	DATABASE_URL: text(),
	/** set by Railway when a volume is attached: where it is mounted (PGlite there survives a redeploy) */
	RAILWAY_VOLUME_MOUNT_PATH: text(),
	DATABASE_POOL_MAX: numberOr(5),
	/** OAuth return origins, comma separated, ":*" for any port; unset: DEFAULT_REDIRECT_ALLOW of oauth.server.ts */
	OAUTH_REDIRECT_ALLOW: text(),
	VAPID_PUBLIC_KEY: text(),
	VAPID_PRIVATE_KEY: text(),
	VAPID_SUBJECT: text(),
	/** opens /api/backup, /api/computer and /api/knowledge to the lw command of the person: the whole content of the app; unset: closed */
	BACKUP_TOKEN: text(),
	/** the wait before a new build is announced by push */
	PUSH_ANNOUNCE_DELAY_MS: numberOr(60_000),
	/** "1": delete once the rows of owners no longer a valid label (ACCESS_CODES, GOOGLE_ACCOUNTS) */
	PURGE_UNKNOWN_OWNERS: z
		.string()
		.optional()
		.transform((v) => v === "1"),
	/** Google sign-in (google/settings.ts): on when the client id, its secret and the guest list are all set */
	GOOGLE_CLIENT_ID: text(),
	GOOGLE_CLIENT_SECRET: text(),
	/** the guest list: "label:email,label:other@example.com", one label per email */
	GOOGLE_ACCOUNTS: text(),
	/** the OpenID provider; https (http only on localhost, for a fake provider in tests) */
	GOOGLE_ISSUER: z
		.string()
		.optional()
		.transform((v) => (v?.trim() || DEFAULT_GOOGLE_ISSUER).replace(/\/+$/, ""))
		.refine(isIssuerUrl, {
			message: "must be an https URL (http only on localhost)",
		}),
	/** the time zone of days and weeks; unset: the one of the profile (the app decides, never this file) */
	APP_TZ: z
		.string()
		.optional()
		.transform((v) => v?.trim() || undefined),
	/** who the person is, as JSON (@lifewright/core/profile); unset: profile/profile.json, if there is one */
	LIFEWRIGHT_PROFILE: text(),
} satisfies EnvShape;

export type PlatformEnvShape = typeof platformEnvShape;
export type PlatformEnvReader = EnvReader<PlatformEnvShape>;

/**
 * Whether this is a built server, which anyone may reach: everything but `vite dev` and a test. Only those two
 * have a code and a signing key of their own, which are in the public source.
 */
export const isBuilt = (read: PlatformEnvReader) =>
	!["development", "test"].includes(read("NODE_ENV") ?? "") &&
	(read("NODE_ENV") === "production" || !read("NODE_TEST_CONTEXT"));

/**
 * The rules of the platform that span variables. An app with an account directory (createAccess
 * `directory`) declares it here too (`accountDirectory: true`): its Google sign-in has no guest list.
 */
const platformRules = (google: GoogleMode): EnvRule[] => [
	(read) => {
		if (!isBuilt(read)) return null;
		const secret = read("SESSION_SECRET");
		return secret && secret.length >= 16
			? null
			: "SESSION_SECRET: the key that signs who is signed in is required, 16 characters or more";
	},
	(read) => {
		if (!isBuilt(read) || !google.guestList) return null;
		return read("ACCESS_CODES")?.trim() || read("GOOGLE_ACCOUNTS")?.trim()
			? null
			: "ACCESS_CODES: without a code nobody could sign in (ACCESS_CODES=me:<a long code>)";
	},
	(read) => {
		const token = read("BACKUP_TOKEN");
		return !token || token.length >= 32
			? null
			: "BACKUP_TOKEN: 32 characters or more";
	},
	// Google sign-in: all three variables or none; then a guest list that parses
	(read) => googleProblems(read, google)[0] ?? null,
	(read) => googleProblems(read, google)[1] ?? null,
];

/** An environment that does not parse: the message names each variable, never a value. */
export class EnvError extends Error {
	readonly problems: string[];
	constructor(problems: string[]) {
		super(`[env] invalid configuration: ${problems.join("; ")}`);
		this.name = "EnvError";
		this.problems = problems;
	}
}

/** "KEY: what is wrong", from zod's first issue (zod's messages say what was expected, not what came). */
const problemOf = (key: string, error: z.ZodError) =>
	`${key}: ${error.issues[0]?.message ?? "invalid"}`;

function reader<S extends EnvShape>(shape: S, source: EnvSource): EnvReader<S> {
	return (key) => {
		const parsed = shape[key].safeParse(source()[key]);
		if (!parsed.success) throw new EnvError([problemOf(key, parsed.error)]);
		return parsed.data;
	};
}

/** The app's variables: any name, but never one of the platform's (its meaning is fixed here). */
type Disjoint<E extends EnvShape> = {
	[K in keyof E]: K extends keyof PlatformEnvShape ? never : E[K];
};

export type AppEnv<E extends EnvShape> = {
	/** a variable of the platform or of the app, parsed now */
	get: EnvReader<PlatformEnvShape & E>;
	/** the platform's variables only: what the package's factories take */
	platform: PlatformEnvReader;
	/** every variable that does not parse, and every broken rule ("KEY: problem"), empty when all is well */
	problems(): string[];
	/** throws an EnvError listing every problem (the boot plugin calls it) */
	assertValid(): void;
	/**
	 * The whole environment as text, for a module whose API takes a raw record so its tests can pass
	 * their own (a bank or food source reading its own variables): declare those variables in the app's
	 * shape too, so the boot check covers them.
	 */
	raw(): Readonly<Record<string, string | undefined>>;
};

/**
 * The app's environment: the platform's variables plus `extra`, read from `source` (process.env).
 * `rules` adds checks across the app's own variables to the platform's.
 */
export function defineEnv<E extends EnvShape>(
	extra: E & Disjoint<E>,
	opts: {
		source?: EnvSource;
		rules?: EnvRule[];
		/** the app keeps its own accounts (createAccess `directory`): Google sign-in without a guest list */
		accountDirectory?: boolean;
	} = {},
): AppEnv<E> {
	const source: EnvSource = opts.source ?? (() => process.env);
	const shape = { ...platformEnvShape, ...extra };
	const rules = [
		...platformRules({ guestList: !opts.accountDirectory }),
		...(opts.rules ?? []),
	];
	const platform = reader(platformEnvShape, source);
	const problems = () => {
		const out: string[] = [];
		const values = source();
		for (const [key, schema] of Object.entries(shape)) {
			const parsed = schema.safeParse(values[key]);
			if (!parsed.success) out.push(problemOf(key, parsed.error));
		}
		// a rule reads variables that may themselves be broken: those are reported above
		for (const rule of rules) {
			try {
				const problem = rule(platform);
				if (problem) out.push(problem);
			} catch {}
		}
		return out;
	};
	return {
		get: reader(shape, source),
		platform,
		problems,
		assertValid() {
			const found = problems();
			if (found.length) throw new EnvError(found);
		},
		raw: source,
	};
}
