// The first thing that `docker compose up` runs (the service first-start of compose.yaml), for someone who
// has only Docker. It makes the secrets of the set once, in a volume of their own, and tells the code to
// sign in with. Every start finds the same ones there.
//
// Nobody has answered a question yet: there is one person, "me", and the apps start neutral.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { replaceFile } from "./local.ts";
import { secretsFor } from "./secrets.ts";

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

/** Makes what is missing in the folder, and says the code until a start went to its end. */
export function firstStart(
	folder: string,
	given: string[],
	say: (text: string) => void,
) {
	const apps = given.map(readApp);
	const { codes, sessions, vapid, database } = secretsFor(
		[PERSON],
		apps.map((a) => a.id),
		folder,
	);
	replaceFile(join(folder, "database"), database, 0);
	for (const { id } of apps)
		replaceFile(
			join(folder, `${id}.env`),
			Object.entries({
				ACCESS_CODES: `${PERSON}:${codes[PERSON]}`,
				SESSION_SECRET: sessions[id],
				DATABASE_URL: `postgres://lifewright:${database}@database:5432/lifewright`,
				VAPID_PUBLIC_KEY: vapid.publicKey,
				VAPID_PRIVATE_KEY: vapid.privateKey,
			})
				.map(([name, value]) => `${name}=${value}\n`)
				.join(""),
			NODE_USER,
		);
	if (existsSync(saidIn(folder))) return;
	say(
		[
			"Lifewright starts for the first time. In a minute, open:",
			...apps.map((a) => `  ${a.name}: ${a.address}`),
			`The code to sign in, the same in every app: ${codes[PERSON]}`,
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
	console.log(
		existsSync(saidIn(folder))
			? secretsFor([PERSON], [], folder).codes[PERSON]
			: "Nothing was started yet: docker compose up",
	);
}

if (import.meta.main) main(process.argv.slice(2));
