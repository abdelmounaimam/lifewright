// The first thing that `docker compose up` runs (the service first-start of compose.yaml), for someone who
// has only Docker. It makes the secrets of the set once, in a volume of their own, and tells the code to
// sign in with. Every start finds the same ones there. Each app has a folder of its own, the only one that its
// container sees.
//
// Nobody has answered a question yet: there is one person, "me", and the apps start neutral.

import { randomBytes } from "node:crypto";
import {
	chownSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { join } from "node:path";

import { replaceFile } from "./local.ts";
import { asPairs, renewCode, type Secrets, secretsFor } from "./secrets.ts";

const PERSON = "me";
/** The account that runs the apps in their image. */
const NODE_USER = 1000;

/** Written once the code was said and everything it needs is there. */
const saidIn = (folder: string) => join(folder, "said");

/** What an app is given: "food http://127.0.0.1:3303 Plateful". */
const readApp = (text: string) => {
	const [id, address, ...name] = text.split(" ");
	return { id, address, name: name.join(" ") };
};

const FILE = "app.env";

function giveApp(folder: string, id: string, s: Secrets) {
	const own = join(folder, id);
	mkdirSync(own, { recursive: true, mode: 0o700 });
	if (process.getuid?.() === 0) chownSync(own, NODE_USER, NODE_USER);
	const renewed = asPairs(s.renewed, [PERSON]);
	replaceFile(
		join(own, FILE),
		Object.entries({
			ACCESS_CODES: asPairs(s.codes, [PERSON]),
			...(renewed && { ACCESS_RENEWED: renewed }),
			SESSION_SECRET: s.sessions[id],
			DATABASE_URL: `postgres://lifewright:${s.database}@database:5432/lifewright`,
			VAPID_PUBLIC_KEY: s.vapid.publicKey,
			VAPID_PRIVATE_KEY: s.vapid.privateKey,
		})
			.map(([name, value]) => `${name}=${value}\n`)
			.join(""),
		NODE_USER,
	);
	// where it was before, beside those of the others
	rmSync(join(folder, `${id}.env`), { force: true });
}

/** Another code: a phone is lost, or someone knows the one there was. */
export function anotherCode(folder: string, say: (text: string) => void) {
	const code = renewCode(PERSON, [], folder);
	const ids = readdirSync(folder).filter((id) =>
		existsSync(join(folder, id, FILE)),
	);
	const secrets = secretsFor([PERSON], ids, folder);
	for (const id of ids) giveApp(folder, id, secrets);
	say(
		[
			`The new code, the same in every app: ${code}`,
			"NOT DONE YET. The one before, and every device and assistant it let in, are shut out when the apps start again: docker compose restart",
		].join("\n"),
	);
}

/** Makes what is missing in the folder, and says the code until a start went to its end. */
export function firstStart(
	folder: string,
	given: string[],
	say: (text: string) => void,
) {
	const apps = given.map(readApp);
	const secrets = secretsFor(
		[PERSON],
		apps.map((a) => a.id),
		folder,
	);
	replaceFile(join(folder, "database"), secrets.database, 0);
	for (const { id } of apps) giveApp(folder, id, secrets);
	if (existsSync(saidIn(folder))) return;
	say(
		[
			"Lifewright starts for the first time. In a minute, open:",
			...apps.map((a) => `  ${a.name}: ${a.address}`),
			`The code to sign in, the same in every app: ${secrets.codes[PERSON]}`,
			"It is not said again. To read it later: docker compose run --rm first-start code",
		].join("\n"),
	);
	replaceFile(saidIn(folder), "yes\n");
}

/** One folder is the other, or is in it: `docker compose` also works from a folder of the clone. */
const isWithin = (one: string, other: string) => {
	const path = (text: string) => `${text.replace(/[\\/]+$/, "")}/`;
	const [a, b] = [one, other].map((f) => path(f.replaceAll("\\", "/")));
	return a.startsWith(b) || b.startsWith(a);
};

/**
 * Docker names a set after the last folder of its path, so two clones called "lifewright" are one set for it.
 * The set remembers the folder it was started from. Returns why this one may not use it, or null.
 */
export function belongsElsewhere(
	folder: string,
	/** where docker compose was typed; empty: it did not say */
	here: string,
	{ takes = false } = {},
): string | null {
	const file = join(folder, "folder");
	const known = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
	if (known && here && !takes && !isWithin(known, here))
		return [
			`Another folder has the same name, and this set of containers is its own: ${known}`,
			`What was written in it is there. Nothing is started from ${here}, and "docker compose down -v" typed here would delete what the other one holds.`,
			`For a set of its own here, write in the file .env of this folder: COMPOSE_PROJECT_NAME=lifewright-${randomBytes(2).toString("hex")}`,
			"To have both open at once, give this one other ports, in the same file: PORT_FOOD=3403, and so on.",
			"If it is the same folder, which moved: docker compose run --rm first-start here",
		].join("\n");
	if (here && (!known || takes)) replaceFile(file, `${here}\n`);
	return null;
}

function main(given: string[]) {
	const folder = "/run/lifewright";
	const refuse = (why: string) => {
		console.error(why);
		process.exitCode = 1;
	};
	if (process.env.LIFEWRIGHT_WITHOUT_DOCKER)
		return refuse(
			"The apps of this copy run without Docker, and what was written in them is there. Nothing is started here: it would be a second, empty set. To start them: pnpm lw start. To move them into Docker with what they hold: pnpm lw start --docker",
		);
	const takes = given[0] === "here";
	const elsewhere = belongsElsewhere(
		folder,
		process.env.LIFEWRIGHT_FOLDER ?? "",
		{ takes },
	);
	if (elsewhere) return refuse(elsewhere);
	if (takes)
		return console.log("This folder has the set now: docker compose up");
	if (given[0] !== "code") return firstStart(folder, given, console.log);
	if (!existsSync(saidIn(folder)))
		return console.log("Nothing was started yet: docker compose up");
	if (given[1] === "--new") return anotherCode(folder, console.log);
	console.log(secretsFor([PERSON], [], folder).codes[PERSON]);
}

if (import.meta.main) main(process.argv.slice(2));
