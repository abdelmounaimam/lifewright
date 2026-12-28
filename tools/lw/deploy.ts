// `lw deploy`: the chosen apps on the internet, for the phone and for the assistant anywhere. One project on the
// person's own Railway account, one database, one small service per app.
//
// The first time for an app, what it holds on this computer goes with it: the app is closed to everyone
// here, a backup is taken, restored there, and compared. Until the two are the same, this computer keeps
// the truth. Its folder is then set aside, never deleted.
//
// What is sent is the code of the app and the shared packages, nothing else: not the life folder, not the
// other apps. The profile goes as a setting of the app, as it does on this computer.
//
// Each step is written in profile/hosting.json before the next one: a command that is cut is run again and
// goes on from there.

import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { type Hosting, regionNear } from "@lifewright/core/hosting";
import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import {
	backupFile,
	contentOf,
	keepAside,
	rowsOf,
	startHere,
	takeBackup,
} from "./backup.ts";
import {
	readHosting,
	refuseIfMovingElsewhere,
	thisComputer,
	writeHosting,
} from "./hosting.ts";
import { handOver, setAside, takeAll } from "./move.ts";
import {
	adoptFromServer,
	configure,
	createProject,
	domainOf,
	ensureService,
	PORT,
	regionsOf,
	services,
	setVariable,
	upload,
	variablesOf,
	whyFailed,
} from "./railway.ts";
import {
	addressOf,
	anyPort,
	hashOf,
	holdsHere,
	inTurn,
	runningApp,
	settingsOf,
	sourcesOf,
	startApp,
	stopApp,
	withBackups,
} from "./run.ts";
import { secretsGiven } from "./secrets.ts";
import { git, list, Refusal, ROOT } from "./shell.ts";

const READY_WITHIN_MS = 15 * 60_000;
const LOOK_EVERY_MS = 4000;

type Say = (text: string) => void;
type OnlineApp = Hosting["apps"][string];

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What an image needs besides the app itself. */
const SHARED = [
	"package.json",
	"pnpm-lock.yaml",
	"pnpm-workspace.yaml",
	"tsconfig.base.json",
	"patches",
	"packages",
];

/**
 * The Dockerfile of the root, for one app at Railway. The app and the commit are written in it, so that no
 * setting there can be missing. The caches are taken out: Railway refuses one that does not carry its own
 * number for the service, and each image is built alone there.
 */
export function dockerfileFor(text: string, path: string, sha: string | null) {
	const given = { APP: path, ...(sha && { BUILD_SHA: sha }) };
	return Object.entries(given)
		.reduce((t, [name, value]) => {
			const line = `\nARG ${name}\n`;
			if (!t.includes(line)) throw new Error(`Dockerfile: no "ARG ${name}"`);
			return t.replace(line, `\nARG ${name}=${value}\n`);
		}, text)
		.replaceAll(/--mount=type=cache\S*\s+/g, "");
}

/** The files of an app and of the shared packages, as they are now, in a folder of their own. */
export function stage(entry: Entry, root = ROOT): string {
	const files = list(
		git(
			[
				"ls-files",
				"-z",
				"--cached",
				"--others",
				"--exclude-standard",
				"--",
				entry.path,
				...SHARED,
			],
			root,
		),
	);
	if (!files.length) throw new Refusal("Git cannot list the files to send.");
	const base = join(root, ".local", "deploy");
	mkdirSync(base, { recursive: true, mode: 0o700 });
	const folder = mkdtempSync(join(base, `${entry.module.id}-`));
	for (const file of files) {
		// deleted since the last commit
		if (!existsSync(join(root, file))) continue;
		mkdirSync(dirname(join(folder, file)), { recursive: true });
		copyFileSync(join(root, file), join(folder, file));
	}
	writeFileSync(
		join(folder, "Dockerfile"),
		dockerfileFor(
			readFileSync(join(root, "Dockerfile"), "utf8"),
			entry.path,
			git(["rev-parse", "--short=7", "HEAD"], root),
		),
	);
	return folder;
}

/** Waits until a service runs its newest deployment, once that one is the one expected. */
async function deployed(
	h: Hosting,
	service: string,
	what: string,
	expected: (deployment: string) => boolean = () => true,
) {
	const until = Date.now() + READY_WITHIN_MS;
	while (Date.now() < until) {
		const now = (await services(h)).find((s) => s.id === service);
		const last = now?.latestDeployment;
		if (last && expected(last.id) && !now.volumeMigrating) {
			const there = !h.region || now.regions.every((r) => r.name === h.region);
			if (last.status === "SUCCESS" && there) return;
			if (["FAILED", "CRASHED"].includes(last.status))
				throw new Refusal(
					`${what} did not start on Railway. If a version ran before, it still runs.\n${await whyFailed(h, service, last.id)}`,
				);
		}
		await wait(LOOK_EVERY_MS);
	}
	throw new Refusal(`${what}: Railway is still working after 15 minutes.`);
}

async function healthy(url: string, name: string) {
	const until = Date.now() + 90_000;
	while (Date.now() < until) {
		const ok = await fetch(`${url}/api/health`, {
			signal: AbortSignal.timeout(10_000),
		}).then(
			(r) => r.ok,
			() => false,
		);
		if (ok) return;
		await wait(2000);
	}
	throw new Refusal(`${name} was started, but ${url} does not answer.`);
}

/** The project and its database. */
async function prepare(
	profile: Profile,
	o: { project?: string; workspace?: string },
	root: string,
	say: Say,
): Promise<Hosting> {
	let h = readHosting(root);
	if (!h) {
		say("Making the project on Railway");
		h = {
			version: 1,
			provider: "railway",
			...(await createProject(o.project ?? "lifewright", o.workspace, root)),
			database: null,
			region: regionNear(profile.people[profile.owner].timeZone),
			apps: {},
		};
		writeHosting(h, root);
	}
	if (!h.database) {
		say("Making the database");
		const database = await ensureService(
			h,
			(s) => s.source?.image?.includes("postgres") ?? false,
			["--database", "postgres"],
			root,
		);
		await place(h, database, root);
		await deployed(h, database, "The database");
		h.database = database;
		writeHosting(h, root);
	}
	return h;
}

/** Near the person: every screen they open goes there and back. */
async function place(h: Hosting, service: string, root: string, deploy = {}) {
	const { region } = h;
	const others = region
		? (await regionsOf(h, service, root)).filter((r) => r !== region)
		: [];
	await configure(h, {
		[service]: {
			deploy: {
				...deploy,
				// in one place only: the one Railway chose by itself is taken out
				...(region && {
					multiRegionConfig: {
						[region]: { numReplicas: 1 },
						...Object.fromEntries(others.map((r) => [r, null])),
					},
				}),
			},
		},
	});
}

async function deployApp(
	entry: Entry,
	profile: Profile,
	h: Hosting,
	root: string,
	o: DeployOptions,
) {
	const { say } = o;
	const { id, name } = entry.module;
	refuseIfMovingElsewhere(id, root);
	let app: OnlineApp | undefined = h.apps[id];
	const keep = (change: Partial<OnlineApp> & { service: string }) => {
		app = {
			url: null,
			live: false,
			from: null,
			code: null,
			settings: null,
			...app,
			...change,
		};
		h.apps[id] = app;
		writeHosting(h, root);
		return app;
	};
	if (!app) {
		say(`${name}: making its place`);
		const label = id.replaceAll("_", "-");
		const service = await ensureService(
			h,
			(s) => s.name === label,
			["--service", label],
			root,
		);
		app = keep({
			service,
			from: hasDataHere(id, root) ? thisComputer(root) : null,
		});
	}
	const { service } = app;
	const url = app.url ?? (await domainOf(h, service));
	if (!app.url) app = keep({ service, url });

	await adoptFromServer(id, root);
	const wanted: Record<string, string> = {
		...settingsOf(entry, profile, root),
		PORT: String(PORT),
		PUBLIC_URL: url,
		VAPID_SUBJECT: url,
		// time to answer the requests in progress before the next version takes over
		RAILWAY_DEPLOYMENT_DRAINING_SECONDS: "10",
	};
	const now = await variablesOf(h, service);
	const changed = Object.entries(wanted).filter(([k, v]) => now[k] !== v);
	const code = sourcesOf(entry, root);
	const settings = hashOf(JSON.stringify(wanted));
	const done = () => {
		// only now: a deployment that failed or was cut is done again the next time
		app = keep({ service, code, settings });
		secretsGiven(id, settings, root);
	};
	// settings that are there but that no deployment took: it is sent again
	const pending = app.settings !== settings && !changed.length;
	if (app.code !== code || pending) {
		if (app.code !== null) {
			for (const [k, v] of changed) await setVariable(h, service, k, v);
		} else {
			await place(h, service, root, {
				healthcheckPath: "/api/health",
				healthcheckTimeout: 120,
			});
			await configure(h, {
				[service]: {
					variables: {
						// a reference: the password of the database stays at Railway
						DATABASE_URL: { value: await databaseReference(h) },
						...Object.fromEntries(changed.map(([k, value]) => [k, { value }])),
					},
				},
			});
		}
		say(`${name}: sending it, then a few minutes to build`);
		const folder = stage(entry, root);
		let sent: string;
		try {
			sent = await upload(h, service, folder);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
		await deployed(h, service, name, (d) => d === sent);
		await healthy(url, name);
		done();
	} else if (changed.length) {
		say(`${name}: new settings`);
		const before = (await services(h)).find((s) => s.id === service)
			?.latestDeployment?.id;
		await configure(h, {
			[service]: {
				variables: Object.fromEntries(
					changed.map(([k, value]) => [k, { value }]),
				),
			},
		});
		await deployed(h, service, name, (d) => d !== before);
		await healthy(url, name);
		done();
	} else await healthy(url, name);

	// until this copy knows where the app is now, a backup would read the place it has left
	const { live } = app;
	const moved = await withBackups(root, async () => {
		let moved: Moved | null = null;
		if (!live) {
			if (hasDataHere(id, root)) {
				say(`${name}: moving what it holds. It is closed on this computer`);
				moved = await moveData(entry, profile, url, root, o.replace);
			}
			keep({ service, live: true, from: null });
		}
		await setAside(id, root);
		return moved;
	});
	return { url, moved };
}

/** In the app, or in a backup that this computer has not brought back yet. */
const hasDataHere = (id: string, root: string) =>
	holdsHere(id, root) || existsSync(join(root, backupFile(id)));

/** What `one` has and `other` does not: rows, without the notes the server keeps for itself. */
function rowsOnlyIn(one: string, other: string) {
	const there = new Set(other.split("\n"));
	return contentOf(one)
		.split("\n")
		.filter(
			(l) =>
				l.startsWith('{"t":') &&
				!l.startsWith('{"t":"app_meta"') &&
				!there.has(l),
		).length;
}

async function databaseReference(h: Hosting) {
	const database = (await services(h)).find((s) => s.id === h.database);
	if (!database) throw new Refusal("The database is not on Railway any more.");
	return `\${{${database.name}.DATABASE_URL}}`;
}

type Moved = { rows: number; missing: Set<string> };

/** What the app holds on this computer, taken there. Returns how many rows. It is stopped here when it
 * worked, and as it was before when it did not. */
export async function moveData(
	entry: Entry,
	profile: Profile,
	url: string,
	root: string,
	replace = false,
): Promise<Moved> {
	const { id, name } = entry.module;
	const wasOpen = runningApp(id, root) !== null;
	// brought back from its backup first, if this computer does not have it yet
	await startHere(entry, profile, root);
	try {
		// on a port that nobody knows: a phone or an assistant left open writes nothing meanwhile
		const { port } = await startApp(entry, profile, root, {
			aside: await anyPort(),
		});
		const { mine, missing } = await takeAll(id, addressOf(port), root);
		const there = await takeBackup(id, url, root);
		const more = rowsOnlyIn(there, mine);
		if (rowsOf(there) > 0) {
			const { kept } = await keepAside(id, url, there, root);
			if (more && !replace)
				throw new Refusal(
					`The ${name} that is on the internet already holds ${more} rows that this computer does not have (saved in ${kept}). Nothing was replaced. Find out with the person which one is right. If it is this computer: pnpm lw deploy ${id} --replace`,
				);
		}
		await handOver(entry, mine, url, root);
		await stopApp(id, root);
		return { rows: rowsOf(mine), missing };
	} catch (e) {
		await stopApp(id, root);
		if (wasOpen) await startApp(entry, profile, root);
		throw e;
	}
}

type DeployOptions = {
	project?: string;
	workspace?: string;
	/** the person said that this computer is right, whatever is online */
	replace?: boolean;
	say: Say;
};

export async function deploy(
	entries: Entry[],
	profile: Profile,
	o: DeployOptions,
	root = ROOT,
) {
	return inTurn("_deploy", root, async () => {
		const h = await prepare(profile, o, root, o.say);
		const done: { entry: Entry; url: string; moved: Moved | null }[] = [];
		for (const entry of entries)
			done.push({
				entry,
				...(await deployApp(entry, profile, h, root, o)),
			});
		return done;
	});
}
