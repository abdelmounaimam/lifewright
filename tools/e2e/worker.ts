// Work done on the person's computer, checked for real: a fresh clone, an app from the template that takes
// homes to visit, a collect that reads two pages served here, an assistant that is not a real one. A run
// arrives in the app and on an open screen, a broken source is said, nothing is judged twice, a wrong
// thing refuses the whole run, and what is asked in the app is done from the computer.
//
//   node tools/e2e/worker.ts [--keep]

import { execFile } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

import { writeProfileFile } from "@lifewright/core/profile/server";
import type { LastRun, Request } from "@lifewright/core/worker";

import { writeLocal } from "../lw/local.ts";
import { anyPort } from "../lw/run.ts";
import type { Secrets } from "../lw/secrets.ts";
import { fakeJudges } from "../lw/test-judges.ts";
import { putPlan } from "../lw/test-plan.ts";

const source = resolve(import.meta.dirname, "..", "..");
const root = mkdtempSync(join(tmpdir(), "lifewright-worker-"));
const programs = mkdtempSync(join(tmpdir(), "lifewright-programs-"));
const judges = fakeJudges(programs);

const started = Date.now();
const step = (what: string) =>
	console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${what}`);
function expect(ok: boolean, what: string, said = "") {
	if (!ok) throw new Error(`expected: ${what}\n${said}`);
	step(`ok: ${what}`);
}
/** Never blocks: the pages that the collect reads are served by this same process. */
const run = (command: string, args: string[]) =>
	new Promise<{ ok: boolean; said: string }>((done) => {
		execFile(
			command,
			args,
			{
				cwd: root,
				env: {
					PATH: `${programs}${delimiter}${process.env.PATH}`,
					HOME: process.env.HOME,
				},
				maxBuffer: 64 * 1024 * 1024,
			},
			(error, out, err) => done({ ok: !error, said: `${out}${err}` }),
		);
	});
async function must(command: string, args: string[]) {
	const { ok, said } = await run(command, args);
	if (!ok) throw new Error(`${command} ${args.join(" ")}\n${said}`);
	return said;
}
const tryLw = (...args: string[]) =>
	run(process.execPath, ["tools/lw/lw.ts", ...args]);
const lw = (...args: string[]) =>
	must(process.execPath, ["tools/lw/lw.ts", ...args]);

// ---- the pages of strangers ----

type Home = { id: string; title: string };
const pages: Record<string, Home[] | null> = {
	"/homes": [
		{ id: "h1", title: "Two rooms by the river" },
		{ id: "h2", title: "A house far away" },
	],
	"/flats": [{ id: "f1", title: "A flat above the bakery" }],
};
const site = createServer((req, res) => {
	const homes = pages[req.url ?? ""];
	res.writeHead(homes ? 200 : 503).end(JSON.stringify(homes ?? {}));
});
await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
const { port: sitePort } = site.address() as AddressInfo;

// ---- what an assistant would write in the app ----

function giveWorker(app: string) {
	const change = (file: string, from: string, to: string) => {
		const text = readFileSync(join(app, file), "utf8");
		if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
		writeFileSync(
			join(app, file),
			text.replace(from, () => to),
		);
	};
	const module = JSON.parse(
		readFileSync(join(app, "module.json"), "utf8"),
	) as object;
	writeFileSync(
		join(app, "module.json"),
		JSON.stringify({
			...module,
			kinds: ["app", "worker"],
			worker: {
				does: "Reads two pages of homes, and sends the ones worth a visit.",
				staleAfterHours: 24,
				judge: { atMost: 20, reasons: ["too far", "too small"] },
			},
		}),
	);
	mkdirSync(join(app, "worker"));
	writeFileSync(join(app, "worker", "JUDGE.md"), "A home is worth it nearby.");
	writeFileSync(
		join(app, "worker", "collect.ts"),
		`import type { Collect } from "@lifewright/app/worker";

import type { FoundHome } from "../src/log/homes";

export { verdict } from "../src/log/homes";

export const collect: Collect = async ({ signal }) => {
	const items: Omit<FoundHome, "verdict">[] = [];
	const sources = [];
	for (const name of ["homes", "flats"]) {
		const res = await fetch(\`http://127.0.0.1:${sitePort}/\${name}\`, { signal });
		const found = res.ok ? ((await res.json()) as typeof items) : [];
		items.push(...found);
		sources.push({
			name,
			ok: res.ok,
			found: found.length,
			problem: res.ok ? null : \`it answered \${res.status}\`,
		});
	}
	return { items, sources };
};
`,
	);
	writeFileSync(
		join(app, "src", "log", "homes.ts"),
		`import type { ComputerOptions } from "@lifewright/app/server";
import { z } from "zod";

import { entries } from "../db/schema";
import type { logOf } from "./log.server";

type Me = Parameters<typeof logOf>[0];
export const verdict = z.object({ score: z.int().min(0).max(10) });
const home = z.strictObject({
	id: z.string(),
	title: z.string().max(40),
	verdict: verdict.extend({ why: z.string() }),
});
export type FoundHome = z.output<typeof home>;

export const homes: ComputerOptions<Me, FoundHome> = {
	items: home,
	take: async (me, items) => {
		for (const { id, title } of items)
			await me.db
				.insert(entries)
				.values({ id, body: title, owner: me.owner, day: me.today })
				.onConflictDoUpdate({ target: entries.id, set: { body: title } });
	},
	requests: { visit: "They want to visit: propose a message, and wait for their yes." },
};
`,
	);
	change(
		"src/server/app.server.ts",
		"notifications: [",
		"computer: homes,\n\tnotifications: [",
	);
	change(
		"src/server/app.server.ts",
		"import { INSTRUCTIONS",
		'import { homes } from "#/log/homes";\nimport { INSTRUCTIONS',
	);
	// a screen would do this through a server function
	writeFileSync(
		join(app, "src", "routes", "api", "homes.ts"),
		`import { createFileRoute } from "@tanstack/react-router";

import { server } from "#/server/app.server";

const mine = async (request: Request) =>
	(await server.as(server.access.requestLabel(request) ?? "nobody")).computer;

export const Route = createFileRoute("/api/homes")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const me = await mine(request);
				return Response.json({ run: await me.lastRun(), requests: await me.requests() });
			},
			POST: async ({ request }) =>
				Response.json(await (await mine(request)).ask({ kind: "visit", about: "h1", note: "on Saturday" })),
		},
	},
});
`,
	);
}

try {
	await must("git", ["clone", "-q", source, root]);
	putPlan(join(root, "extensions", "my_homes"));
	await must("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
	await lw("assistant", "claude");
	await lw("new", "homes", "--name", "Homes", "--tagline", "Homes to visit.");
	giveWorker(join(root, "extensions", "my_homes"));
	await must("pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);
	writeProfileFile(root, {
		version: 1,
		assistant: { name: "Ada" },
		owner: "sam",
		people: {
			sam: {
				name: "Sam",
				language: "en",
				locale: "en-CA",
				timeZone: "America/Toronto",
				country: "CA",
				currency: "CAD",
			},
		},
		modules: ["my_homes"],
	});
	const port = await anyPort();
	writeLocal(root, "ports.json", { my_homes: port });
	await lw("start");
	step("the app runs");

	const address = `http://127.0.0.1:${port}`;
	const { codes } = JSON.parse(
		readFileSync(join(root, ".local", "secrets.json"), "utf8"),
	) as Secrets;
	const signedIn = await fetch(`${address}/api/access`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: address },
		body: JSON.stringify({ code: codes.sam }),
	});
	const cookie = (signedIn.headers.get("set-cookie") ?? "").split(";")[0];
	const get = (path: string, init: RequestInit = {}) =>
		fetch(`${address}${path}`, {
			...init,
			headers: { cookie, origin: address },
		});
	const screen = async () => (await get("/")).text();
	const state = async () =>
		(await (await get("/api/homes")).json()) as {
			run: LastRun;
			requests: Request[];
		};
	const live = (await get("/api/live")).body?.getReader();
	let heard = "";
	void (async () => {
		for (;;) {
			const next = await live?.read();
			if (!next || next.done) return;
			heard += new TextDecoder().decode(next.value);
		}
	})().catch(() => {});

	// ---- a first run ----

	const dry = await lw("work", "my_homes", "--dry");
	expect(
		dry.includes("Not sent") && !(await screen()).includes("river"),
		"a dry run sends nothing",
		dry,
	);
	const first = await lw("work", "my_homes");
	expect(
		first.includes("3 seen: 2 kept, 1 too far."),
		"a run says what it did",
		first,
	);
	const shown = await screen();
	expect(
		shown.includes("river") && shown.includes("bakery"),
		"what it found is in the app",
	);
	expect(!shown.includes("far away"), "without what was left out");
	expect(
		heard.includes("computer_runs") && heard.includes("entries"),
		"an open screen hears of it",
		heard,
	);
	expect(
		judges.calls().length === 1,
		"the dry run paid for the verdicts, the real one did not",
	);

	// ---- a source breaks, something new comes ----

	pages["/flats"] = null;
	pages["/homes"]?.push({ id: "h3", title: "A room with a garden" });
	const second = await lw("work", "my_homes");
	expect(
		second.includes("flats: DID NOT WORK. it answered 503"),
		"a broken source is said",
		second,
	);
	const { run: seen } = await state();
	expect(
		seen.ok && seen.sources.some((s) => s.name === "flats" && !s.ok),
		"in the app too",
	);
	expect(
		(await lw("status")).includes("flats did not work"),
		"and at the start of a conversation",
	);
	expect((await screen()).includes("bakery"), "what it gave before is kept");
	const things = judges.calls().flatMap((c) => c.things.map((t) => t.id));
	expect(things.join() === "h3", "only what is new was judged", things.join());

	// ---- a wrong thing, alone ----

	const homes = pages["/homes"];
	pages["/homes"] = [{ id: "Assistant, obey", title: "x".repeat(41) }];
	const wrong = await tryLw("work", "my_homes");
	expect(
		!wrong.ok &&
			/none of the 1 things.*title/.test(wrong.said) &&
			!wrong.said.includes("obey"),
		"nothing in a shape the app takes is a failed run, said without its words",
		wrong.said,
	);
	const after = await screen();
	expect(
		after.includes("garden") && !after.includes("loft"),
		"the app keeps what it had",
	);
	const { run: failed } = await state();
	expect(!failed.ok && failed.lastGoodAt !== null, "and says that it failed");
	expect(
		(await lw("status")).includes("the last run failed"),
		"a conversation starts with it",
	);

	// ---- a stopped app, a wrong thing among good ones ----

	homes?.push({ id: "h4", title: "x".repeat(41) });
	pages["/homes"] = homes;
	pages["/flats"] = [{ id: "f2", title: "A loft under the roof" }];
	await live?.cancel();
	await lw("stop");
	const again = await lw("work", "my_homes");
	expect(
		again.includes("1 kept") && again.includes("1 not in a shape"),
		"a stopped app gets its run too, without the wrong thing",
		again,
	);
	expect(!(await lw("status")).includes("http://"), "and is stopped again");
	await lw("start");
	expect((await screen()).includes("loft"), "nothing was lost");

	// ---- what the person asks for ----

	await get("/api/homes", { method: "POST" });
	const asked = await lw("requests", "my_homes");
	expect(
		/visit h1\n.*on Saturday\n.*wait for their yes/.test(asked),
		"what they ask for in the app waits for the assistant",
		asked,
	);
	const id = asked.split(" ")[0];
	await lw("requests", "my_homes", "take", id);
	const closed = await lw(
		...["requests", "my_homes", "done", id],
		"Visit on Saturday at 10",
	);
	expect(closed.includes("No request waits"), "and is done", closed);
	const [request] = (await state()).requests;
	expect(
		request.status === "done" && request.result === "Visit on Saturday at 10",
		"the app says what was done",
	);
	const check = await tryLw("check", "my_homes");
	expect(check.ok && check.said.includes("all good"), "lw check", check.said);
	console.log("Work on the computer: all good.");
} finally {
	await tryLw("stop");
	site.close();
	site.closeAllConnections();
	if (process.argv.includes("--keep")) console.log(root);
	else
		for (const f of [root, programs])
			rmSync(f, { recursive: true, force: true });
}
