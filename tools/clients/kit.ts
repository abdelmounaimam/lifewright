// What a client for a site is written with (clients/<site>/client.ts, see the site-client skill). The
// limits live here, so that no client can forget one: only the hosts it names, only reading, slowly, a
// small number a day, and a full stop when the site says stop. Nothing here goes round a refusal, and
// nothing hides what is asking.

import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { z } from "zod";

import type { Check } from "../lw/doctor.ts";
import { readLocal, writeLocal } from "../lw/local.ts";
import { inTurn } from "../lw/run.ts";
import { Refusal, ROOT } from "../lw/shell.ts";

export { z };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The most any client may ask. A client can only be slower. */
const LIMITS = { pauseSeconds: 1.5, perRun: 60, perDay: 200 };
const GIVES_UP_MS = 30_000;
const WHO = "Lifewright (the assistant of one person, reading for them)";

/** Names the command uses itself. */
const TAKEN = ["check", "doctor", "forget", "session"];
/** Headers that would pretend to be something else, or carry the session outside of its file. */
const NOT_YOURS =
	/^(?:user-agent|cookie|authorization|referer|origin|forwarded|via|x-forwarded-.*|x-real-ip|sec-.*)$/i;

/** Pages that stand in front of a site. Their markers appear on no ordinary page. */
const WALL =
	/captcha-delivery\.com|_cf_chl_opt|px-captcha|_Incapsula_Resource|<title>\s*(?:Just a moment|Attention Required|Access denied|Pardon Our Interruption)|(?:verify|confirm|prove)(?: that)? you(?: are|['’]re) (?:a )?(?:human|not a robot)(?=\s*(?:[.!?:<]|by\b|to\b|before\b|$))|unusual traffic from your/i;
/** Words that an ordinary page may hold too: they count when the answer is not what was expected. */
const MAYBE_WALL = /captcha|are you a robot|not a robot|turnstile/i;
const HUMAN = "a page that asks for a human";
const SIGN_IN = /\/(?:log|sign)[-_]?in\b|\/auth\b|\/checkpoint\b/i;

type Cookie = {
	name: string;
	value: string;
	domain: string;
	path?: string;
	secure?: boolean;
	/** seconds; missing or negative: as long as the browser is open */
	expires?: number;
};
export type Session = { savedAt: number; cookies: Cookie[] };

type State = {
	day: string;
	/** requests of that day */
	asked: number;
	last: number;
	/** refusals since the last good answer */
	refusals: number;
	/** `until` null: until the person signs in again */
	stopped?: { why: string; at: number; until: number | null };
};
const NEW: State = { day: "", asked: 0, last: 0, refusals: 0 };

export type Args = Record<string, string | undefined>;

export type Ask = {
	/**
	 * Reads one address. `shape` says every field the client depends on, and nothing else: what is not
	 * there throws with its name. An answer in JSON is given to it parsed, a page as text.
	 *
	 * `post` is for a site that searches by POST. `because` says why it is only a read.
	 */
	<T>(
		url: string | URL,
		shape: z.ZodType<T>,
		post?: { post: object; because: string },
	): Promise<T>;
	/** Counts what was seen and not given back, so that nothing disappears in silence. */
	leaveOut(reason: string, count?: number): void;
};

type Read = (ask: Ask, args: Args) => Promise<unknown>;
type Reads = Record<string, Read>;
type Data<R extends Reads, K extends keyof R> = Awaited<ReturnType<R[K]>>;

type FromCookie = { cookie: string };
/** The value of a header that a site wants copied from a cookie. The client never sees it. */
export const fromCookie = (cookie: string): FromCookie => ({ cookie });

export type Definition<R extends Reads> = {
	/** the name of its folder in clients/ */
	site: string;
	/** exact names, all of them: "www.example.com" */
	hosts: string[];
	/** whether it reads with the person's own session */
	account: boolean;
	/** what the site needs to answer, and only that */
	headers?: Record<string, string | FromCookie>;
	/** slower than the kit, for example what the robots.txt of the site asks */
	limits?: Partial<typeof LIMITS>;
	reads: R;
	/**
	 * For each read, the arguments of a question that always has an answer. `fresh` holds what the reads
	 * before it have just answered: an id is taken there, never written here, because a thing that was
	 * removed would look like a site that changed.
	 */
	doctor: { [K in keyof R]: (fresh: { [P in keyof R]: Data<R, P> }) => Args };
};

/** What the kit needs from outside, so that a test has its own clock and folder. */
export type World = {
	root: string;
	now: () => number;
	wait: (ms: number) => Promise<unknown>;
	chance: () => number;
};
const REAL: World = {
	root: ROOT,
	now: Date.now,
	wait: (ms) => sleep(ms),
	chance: Math.random,
};

export const folderOf = (site: string) => join("clients", site);
export const isSite = (name: string) =>
	/^[a-z][a-z0-9-]*$/.test(name) && name !== "list";
const stateFile = (site: string) => join(folderOf(site), "state.json");
export const sessionFile = (site: string) =>
	join(folderOf(site), "session.json");

export const defineClient = <R extends Reads>(d: Definition<R>) =>
	clientIn(REAL, d);
export type Client = ReturnType<typeof defineClient>;

export function clientIn<R extends Reads>(world: World, d: Definition<R>) {
	const { root, now } = world;
	const { site, hosts } = d;
	refuseWrong(d);
	const limits = {
		pauseSeconds: Math.max(
			LIMITS.pauseSeconds,
			d.limits?.pauseSeconds ?? LIMITS.pauseSeconds,
		),
		perRun: Math.min(LIMITS.perRun, d.limits?.perRun ?? LIMITS.perRun),
		perDay: Math.min(LIMITS.perDay, d.limits?.perDay ?? LIMITS.perDay),
	};
	let askedNow = 0;

	const session = () =>
		d.account ? readLocal<Session | null>(root, sessionFile(site), null) : null;
	const state = () => readLocal(root, stateFile(site), NEW);
	const save = (s: State) => writeLocal(root, stateFile(site), s);
	/** Whatever asks or writes the state waits for its turn, in this process and in the others. */
	const alone = <T>(work: () => T | Promise<T>) =>
		inTurn(folderOf(site), root, async () => work());

	/** What the site said, while it still holds; null: it may be asked. */
	function stopped() {
		const { stopped: stop } = state();
		if (!stop) return null;
		const over =
			stop.until === null
				? (session()?.savedAt ?? 0) > stop.at
				: stop.until <= now();
		return over ? null : stop;
	}

	const said = ({ why, until }: NonNullable<State["stopped"]>) =>
		until === null
			? `${site} does not know the person any more (${why}). Nothing is asked there until they have signed in again by themselves: "Sign in" in the site-client skill.`
			: `${site} said stop (${why}). Nothing is asked there before ${new Date(until).toLocaleString()}, whoever asks, and that is not to be worked around. Tell the person. Until then, and for good if it comes back: the mail alerts of the site, or links they paste.`;

	/** Writes the stop on disk before saying it: the next run, tomorrow or in another process, obeys it. */
	function stop(
		why: string,
		until: number | null,
		refusals = state().refusals,
	): never {
		const it = { why, at: now(), until };
		save({ ...state(), refusals, stopped: it });
		throw new Refusal(said(it));
	}

	/** A day; a week when it had already refused and no read worked since. */
	function refused(why: string, later = 0): never {
		const { refusals } = state();
		const wait = refusals ? 7 * DAY : DAY;
		return stop(why, Math.max(now() + wait, later), refusals + 1);
	}

	/** Signing in again is what repairs this one, and only the person can. */
	const signedOut = (why: string): never =>
		d.account ? stop(why, null) : refused(`${why}: it wants an account`);

	function headersFor(url: URL) {
		const headers = new Headers({ accept: "application/json, text/html, */*" });
		const known = session();
		if (d.account && !known)
			throw new Refusal(
				`There is no session for ${site}: the person signs in first ("Sign in" in the site-client skill).`,
			);
		const cookies = (known?.cookies ?? []).filter((c) =>
			belongs(c, url, now()),
		);
		for (const [name, value] of Object.entries(d.headers ?? {})) {
			if (typeof value === "string") put(headers, name, value);
			else {
				const cookie = cookies.find((c) => c.name === value.cookie)?.value;
				if (cookie === undefined)
					throw new Refusal(
						`The session of ${site} has no cookie "${value.cookie}": the person signs in again, or the site changed.`,
					);
				put(headers, name, decoded(cookie));
			}
		}
		headers.set("user-agent", WHO);
		if (cookies.length)
			put(
				headers,
				"cookie",
				cookies.map((c) => `${c.name}=${c.value}`).join("; "),
			);
		return headers;
	}

	/** One request, when it is allowed. */
	const request = (url: URL, body?: object) =>
		alone(async () => {
			const stop = stopped();
			if (stop) throw new Refusal(said(stop));
			const day = new Date(now()).toISOString().slice(0, 10);
			let s = state();
			if (s.day !== day) s = { ...s, day, asked: 0 };
			if (askedNow >= limits.perRun)
				throw new Refusal(
					`${site}: ${limits.perRun} requests in one run is the most. Read less at a time.`,
				);
			if (s.asked >= limits.perDay)
				throw new Refusal(
					`${site}: ${limits.perDay} requests in one day is the most. The rest waits for tomorrow.`,
				);
			const headers = headersFor(url);
			const pause = limits.pauseSeconds * 1000 * (1 + world.chance());
			// never longer than one pause, even if the clock of the computer was moved
			await world.wait(Math.max(0, Math.min(pause, s.last + pause - now())));
			askedNow++;
			// counted before it leaves: a crash does not make a request free
			save({ ...s, stopped: undefined, asked: s.asked + 1, last: now() });
			if (body && !(body instanceof URLSearchParams))
				headers.set("content-type", "application/json");
			let answer: Response;
			let text: string;
			try {
				answer = await fetch(url, {
					method: body ? "POST" : "GET",
					headers,
					redirect: "manual",
					signal: AbortSignal.timeout(GIVES_UP_MS),
					body:
						body instanceof URLSearchParams
							? body
							: body && JSON.stringify(body),
				});
				text = await answer.text();
			} catch (e) {
				const why = (e as { cause?: { code?: string } }).cause?.code;
				throw new Refusal(
					`${url.host} did not answer (${why ?? (e as Error).name}).`,
				);
			}
			obey(answer, text);
			save({ ...state(), last: now() });
			return { answer, text };
		});

	/** Stops when the site says so, in any of the ways sites say it. */
	function obey(answer: Response, text: string) {
		const { status, headers } = answer;
		const after = headers.get("retry-after");
		const later = after ? laterThan(after, now()) : 0;
		const wall =
			headers.has("cf-mitigated") ||
			headers.has("x-amzn-waf-action") ||
			(isPage(text) && WALL.test(text));
		if (wall) refused(HUMAN, later);
		if (status === 403) refused("403, refused", later);
		if (status === 429) refused("429, too many requests", later);
		if (status === 401) signedOut("401, not signed in");
		if (later) stop(`${status}, come back later`, later);
	}

	async function get(first: URL, body?: object) {
		let url = first;
		for (let hops = 0; hops < 5; hops++) {
			if (!hosts.includes(url.host) || !isSafe(url))
				throw new Refusal(
					hops
						? `${site}: the site sent the request to ${url.host}, which this client does not read. If it is where one signs in, the person signs in again. Nothing was asked there.`
						: `${site}: ${url.protocol}//${url.host} is not one of the hosts of this client (${hosts.join(", ")}, in https).`,
				);
			const { answer, text } = await request(url, body);
			const to = answer.status >= 300 && answer.headers.get("location");
			if (!to) {
				if (!answer.ok)
					throw new Refusal(
						`${url.host}${url.pathname} answered ${answer.status}.`,
					);
				return text;
			}
			url = new URL(to, url);
			// a site behind a proxy may name itself in http: a browser goes on in https, and so does this
			if (!isSafe(url)) url.protocol = "https:";
			if (hosts.includes(url.host) && SIGN_IN.test(url.pathname))
				await alone(() => signedOut("it sent this to its sign in page"));
			if (body)
				throw new Refusal(
					`${first.host}${first.pathname} sends a search somewhere else: the site changed.`,
				);
		}
		throw new Refusal(`${site}: ${first.host} sends from page to page.`);
	}

	async function read<K extends keyof R & string>(
		name: K,
		args: Args = {},
	): Promise<{ data: Data<R, K>; leftOut: Record<string, number> }> {
		if (!Object.hasOwn(d.reads, name))
			throw new Refusal(
				`${site} has no read "${name}": ${Object.keys(d.reads).join(", ")}.`,
			);
		const leftOut: Record<string, number> = {};
		let text = "";
		const ask: Ask = async (address, shape, post) => {
			if (post && !post.because.trim())
				throw new Refusal(
					`${site}, read "${name}": a POST says why it is only a read.`,
				);
			const url = new URL(address);
			if (
				[...textsIn(post?.post), ...url.searchParams.values()].some((text) =>
					MUTATION.test(text),
				)
			)
				throw new Refusal(
					`${site}, read "${name}": this would change something on the site. A client only reads.`,
				);
			text = await get(url, post?.post);
			return shape.parse(parsed(text));
		};
		ask.leaveOut = (reason, count = 1) => {
			leftOut[reason] = (leftOut[reason] ?? 0) + count;
		};
		const used = new Set<string | symbol>();
		const seen = new Proxy(args, {
			get(from, key) {
				used.add(key);
				return from[key as string];
			},
		});
		let data: Data<R, K>;
		try {
			data = (await d.reads[name](ask, seen)) as Data<R, K>;
		} catch (e) {
			if (e instanceof Refusal) throw e;
			if (isPage(text) && MAYBE_WALL.test(text))
				await alone(() => refused(HUMAN));
			throw new Refusal(
				`${site}, read "${name}": ${whatBroke(e)}. ${d.account ? "They are signed out there, or the site changed" : "The site probably changed"}: pnpm lw client ${site} doctor, then derive this read again. It does not mean that there is nothing.`,
			);
		}
		if (state().refusals) await alone(() => save({ ...state(), refusals: 0 }));
		const ignored = Object.keys(args).filter((key) => !used.has(key));
		if (ignored.length)
			throw new Refusal(
				`${site}, read "${name}" did not use: ${ignored.join(", ")}. See its README.`,
			);
		return { data, leftOut };
	}

	/** Tries every read, each with what the others have just answered. */
	async function doctor(): Promise<Check[]> {
		const fresh: Record<string, unknown> = {};
		const answers = new Proxy(fresh, {
			get(from, key) {
				if (!Object.hasOwn(from, key))
					throw new Refusal(
						`Not tried: it needs an answer of "${String(key)}", which has none.`,
					);
				return from[key as string];
			},
		}) as { [P in keyof R]: Data<R, P> };
		const checks: Check[] = [];
		for (const name of Object.keys(d.reads)) {
			const what = `${site}, ${name}`;
			try {
				const { data } = await read(name, d.doctor[name](answers));
				if (isEmpty(data))
					throw new Refusal(
						"It answered nothing to a question that always has an answer: the site changed, derive this read again.",
					);
				fresh[name] = data;
				checks.push({ what, ok: true });
			} catch (e) {
				checks.push({
					what,
					ok: false,
					fix: e instanceof Refusal ? e.message : whatBroke(e),
				});
			}
		}
		return checks;
	}

	return {
		site,
		hosts,
		account: d.account,
		reads: Object.keys(d.reads),
		read,
		doctor,
		/** why nothing is asked now, or null */
		stopped: () => {
			const stop = stopped();
			return stop && said(stop);
		},
	};
}

function refuseWrong(
	d: Pick<Definition<Reads>, "site" | "headers"> & {
		reads: object;
		doctor: object;
	},
) {
	const wrong = (what: string) => {
		throw new Refusal(`clients/${d.site}/client.ts: ${what}`);
	};
	if (!isSite(d.site))
		wrong("`site` is a word in small letters, the name of its folder.");
	for (const name of Object.keys(d.reads)) {
		if (TAKEN.includes(name)) wrong(`a read cannot be called "${name}".`);
		if (!Object.hasOwn(d.doctor, name))
			wrong(`the doctor does not try "${name}": it tries every read.`);
	}
	for (const name of Object.keys(d.headers ?? {}))
		if (NOT_YOURS.test(name))
			wrong(
				`the header "${name}" is not set by a client: it would hide who asks, or hold the session.`,
			);
}

/** Over https; a page of this very computer, for tests, may do without. */
const isSafe = (url: URL) =>
	url.protocol === "https:" || url.hostname === "127.0.0.1";

/** Whether a browser would send this cookie there. */
const belongs = (c: Cookie, url: URL, now: number) =>
	cookieFits(c, url.hostname) &&
	url.pathname.startsWith(c.path ?? "/") &&
	(!c.secure || isSafe(url)) &&
	(!c.expires || c.expires < 0 || c.expires * 1000 > now);

export const cookieFits = ({ domain }: Cookie, host: string) =>
	domain.startsWith(".")
		? `.${host}`.endsWith(domain.toLowerCase())
		: host === domain.toLowerCase();

/** The error of a header that cannot be sent shows its value. */
function put(headers: Headers, name: string, value: string) {
	try {
		headers.set(name, value);
	} catch {
		throw new Refusal(
			`The header "${name}" cannot be sent: its value is not text that a header takes.`,
		);
	}
}

/** As the page of a site does before it copies a cookie in a header. */
function decoded(value: string) {
	const bare = value.replace(/^"(.*)"$/, "$1");
	try {
		return decodeURIComponent(bare);
	} catch {
		return bare;
	}
}

/** Seconds or a date; at least an hour, which is also what something unreadable means. */
function laterThan(header: string, now: number) {
	const at = /^\d+$/.test(header.trim())
		? now + Number(header) * 1000
		: Date.parse(header);
	return Math.min(Math.max(at || 0, now + HOUR), now + 30 * DAY);
}

/** JSON whatever the site calls it, without the prefix some put before it; anything else is text. */
function parsed(text: string): unknown {
	const json = text.replace(/^\)\]\}',?\s*/, "").trimStart();
	if (!/^[[{]/.test(json)) return text;
	try {
		return JSON.parse(json);
	} catch {
		return text;
	}
}

const isPage = (text: string) => /^\s*</.test(text);

/** GraphQL that writes, wherever it is in a request: after a comment, in a batch, in a form. */
const MUTATION = /\bmutation\b[^{}]*\{/;

function textsIn(body: unknown): string[] {
	if (typeof body === "string") return [body];
	if (body instanceof URLSearchParams) return [...body.values()];
	return body && typeof body === "object"
		? Object.values(body).flatMap(textsIn)
		: [];
}

/** [] and "", and { items: [], total: 0, more: false } as well. */
const isEmpty = (data: unknown): boolean =>
	!data || (typeof data === "object" && Object.values(data).every(isEmpty));

/** The field, never its value: an answer may hold something private. */
function whatBroke(e: unknown) {
	if (e instanceof z.ZodError) {
		const [{ path, message }] = e.issues;
		return `${path.length ? `"${path.join(".")}"` : "the answer"} is not what it was (${message})`;
	}
	return e instanceof SyntaxError
		? "something in the answer is not JSON any more"
		: `its code failed (${e instanceof Error ? e.message : typeof e})`;
}
