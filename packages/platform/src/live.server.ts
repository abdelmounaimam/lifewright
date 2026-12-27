// Live screens: whoever writes to the database (the app, the MCP server, a background job, psql), the
// person's open screens read their data again. The path of one change:
//
//   a trigger on the table  ->  NOTIFY life_changes {schema, table, owner}   (sent on commit only)
//   one LISTEN connection per server process (startFeed)
//   GET /api/live, server-sent events, only the changes of the session's owner
//   the shell (useLiveRefresh of @lifewright/ui) reads the screens' data again
//
// A change carries no data, only "something of yours changed": what a person may see is decided where
// it always was, in the reads. NOTIFY keeps no history, so each time a gap was possible (the stream
// opens, the database connection comes back) the screens are told to read again.
//
//   // the app's src/server/live.server.ts
//   export const live = createLive({ app: "food", schema: "food", getDatabase });
//   // src/routes/api/live.ts
//   GET: ({ request }) => live.stream(request, access.requestLabel(request))
//
// The triggers are in the app's migrations (<n>_live_changes.sql). Never on a table that a read
// writes to (a cache, a last-seen date): each read would announce a change and be read again, forever.

import { z } from "zod";

import type { Database, Schema } from "./db/client.server";

/** The one channel, for every app of a database. */
export const LIVE_CHANNEL = "life_changes";

/** A comment this often keeps proxies from closing a quiet stream. */
const PING_MS = 25_000;
/** A stream ends after this long and the browser opens another: the session is checked again. */
const MAX_AGE_MS = 10 * 60_000;

const changeSchema = z.object({
	schema: z.string(),
	table: z.string(),
	owner: z.string(),
});

/** What a stream says: which tables changed, or null when anything may have (after a gap). */
type Listener = (table: string | null) => void;

type Feed = {
	listeners: Map<string, Set<Listener>>;
	/** how to end each open stream, and whose it is */
	streams: Map<() => void, string>;
	/** gives the way to stop listening to the database */
	started?: Promise<() => Promise<void>>;
};

export type LiveOptions = {
	app: string;
	/** the app's Postgres schema: on a shared database, the other apps' changes are left out */
	schema: string;
	getDatabase: () => Promise<Pick<Database<Schema>, "listen">>;
	/** other apps' tables whose changes show here too, on a shared database ("food.weights") */
	alsoTables?: readonly string[];
	/** called before the screens are told: drops what this process remembers of the owner's data */
	onChange?: (owner: string) => void;
	pingMs?: number;
	maxAgeMs?: number;
};

export function createLive(o: LiveOptions) {
	// one per process, like the database: in dev the routes may load separate copies of this module
	const key = `__${o.app}Live`;
	const G = globalThis as typeof globalThis & Record<string, Feed | undefined>;
	const feed = (): Feed =>
		(G[key] ??= { listeners: new Map(), streams: new Map() });

	function onMessage(payload: string) {
		let json: unknown;
		try {
			json = JSON.parse(payload);
		} catch {
			return;
		}
		const change = changeSchema.safeParse(json);
		if (!change.success) return;
		const { schema, table, owner } = change.data;
		if (schema !== o.schema && !o.alsoTables?.includes(`${schema}.${table}`))
			return;
		o.onChange?.(owner);
		for (const l of feed().listeners.get(owner) ?? []) l(table);
	}

	/** Listening again after a lost connection: what was notified meanwhile is unknown. */
	function onReady() {
		for (const [owner, set] of feed().listeners) {
			o.onChange?.(owner);
			for (const l of set) l(null);
		}
	}

	/** Listens to the database, once per process, from the first open screen on. */
	function start(): Promise<unknown> {
		const f = feed();
		f.started ??= o
			.getDatabase()
			.then((d) => d.listen(LIVE_CHANNEL, onMessage, onReady))
			.catch((err: unknown) => {
				// the next stream tries again
				f.started = undefined;
				throw err;
			});
		return f.started;
	}

	/** Calls `listener` at each change of `owner`'s data. Returns the way to stop. */
	async function subscribe(owner: string, listener: Listener) {
		await start();
		const { listeners } = feed();
		const set = listeners.get(owner) ?? new Set<Listener>();
		listeners.set(owner, set.add(listener));
		return () => {
			set.delete(listener);
			if (!set.size && listeners.get(owner) === set) listeners.delete(owner);
		};
	}

	/**
	 * GET /api/live: the changes of `owner`, as server-sent events. `owner` is who the app's session says
	 * is signed in (null: nobody, 401), never a value the request carries.
	 */
	async function stream(
		request: Request,
		owner: string | null,
	): Promise<Response> {
		const noStore = { "cache-control": "no-store" };
		if (!owner)
			return Response.json(
				{ error: "Sign in again." },
				{ status: 401, headers: noStore },
			);
		const encoder = new TextEncoder();
		let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
		let stop = () => {};
		const send = (text: string) => {
			try {
				controller?.enqueue(encoder.encode(text));
			} catch {
				stop(); // the browser is gone
			}
		};
		const change = (table: string | null) =>
			send(`event: change\ndata: ${JSON.stringify({ table })}\n\n`);
		let unsubscribe: () => void;
		try {
			unsubscribe = await subscribe(owner, change);
		} catch (err) {
			console.error("[live]", err instanceof Error ? err.message : err);
			return Response.json(
				{ error: "Unavailable." },
				{ status: 503, headers: noStore },
			);
		}
		const ping = setInterval(() => send(": ping\n\n"), o.pingMs ?? PING_MS);
		const end = setTimeout(() => stop(), o.maxAgeMs ?? MAX_AGE_MS);
		ping.unref();
		end.unref();
		stop = () => {
			stop = () => {};
			clearInterval(ping);
			clearTimeout(end);
			feed().streams.delete(endStream);
			unsubscribe();
			try {
				controller?.close();
			} catch {
				// already closed by the browser
			}
		};
		const endStream = () => stop();
		feed().streams.set(endStream, owner);
		request.signal.addEventListener("abort", endStream, { once: true });
		const body = new ReadableStream<Uint8Array>({
			start(c) {
				controller = c;
				// subscribed before this line: a write from now on is announced, one before is read now
				send("retry: 2000\n\n");
				change(null);
			},
			cancel: () => stop(),
		});
		return new Response(body, {
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-store, no-transform",
				"x-accel-buffering": "no",
			},
		});
	}

	/**
	 * Before the database closes or is replaced: ends every open stream. One stream left open holds a
	 * server that stops until it is killed, with its database open. The browser connects again by itself,
	 * to the next server or the next database, and reads everything again.
	 */
	async function endAll() {
		const f = feed();
		for (const end of [...f.streams.keys()]) end();
		const { started } = f;
		f.started = undefined;
		// a database that is gone never answers: nobody waits for it
		await Promise.race([
			started?.then((stop) => stop()).catch(() => {}),
			new Promise((done) => setTimeout(done, 1000).unref()),
		]);
	}

	/** Ends the open streams of one person. Their browsers ask again, and only one still signed in gets in. */
	function endOf(owner: string) {
		for (const [end, whose] of [...feed().streams]) if (whose === owner) end();
	}

	return { stream, subscribe, endAll, endOf };
}
