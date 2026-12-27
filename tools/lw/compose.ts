// The apps as a set of containers: one Postgres, one database, a schema per app. Said once here, used
// twice:
//   compose.yaml          for someone who has only Docker: every app of apps/, neutral, with secrets made at
//                         the first start (first-start.ts). Written by `pnpm lw compose`, a test compares it.
//   .local/docker.json    for someone's own copy: their apps, their profile, their secrets (containers.ts)

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { type Entry, readRegistry } from "@lifewright/core/registry";

import { ROOT } from "./shell.ts";

/** The service, the account and the database have one name each, the same in both sets. */
export const DATABASE = "database";
export const DB_NAME = "lifewright";
export const COMPOSE_FILE = "compose.yaml";
/** The volume of the secrets, and where the containers find it. They are files and never variables: Docker
 * shows the variables of a container to anyone who asks (docker inspect, docker compose config). An app sees
 * the folder of its name in it, and nothing of the others. They still share one account of the database. */
export const SECRETS_VOLUME = "secrets";
export const SECRETS = "/run/lifewright";
/** What `docker compose up` alone gives an app, in its folder. */
export const APP_ENV = "app.env";
const PORT = 3000;

type Json = string | number | boolean | Json[] | { [key: string]: Json };
export type Service = { [key: string]: Json };

/** Stays after a restart of the computer. The log is kept short by Docker. */
const ALWAYS = {
	restart: "unless-stopped",
	logging: { driver: "local" },
};

const looks = (test: string[], startPeriod: string) => ({
	test: ["CMD", ...test],
	interval: "30s",
	timeout: "5s",
	retries: 3,
	// often while it starts, rarely after
	start_period: startPeriod,
	start_interval: "1s",
});

const secretsVolume = (more = "") => `${SECRETS_VOLUME}:${SECRETS}${more}`;
const ownSecrets = (id: string) => ({
	type: "volume",
	source: SECRETS_VOLUME,
	target: SECRETS,
	read_only: true,
	volume: { subpath: id },
});

export const databaseService = (more: Service = {}): Service => ({
	image: "postgres:18",
	...ALWAYS,
	environment: {
		POSTGRES_USER: DB_NAME,
		POSTGRES_DB: DB_NAME,
		POSTGRES_PASSWORD_FILE: `${SECRETS}/${DATABASE}`,
	},
	// 18 keeps its files in a folder of its version: the volume is the folder above
	volumes: [`${DATABASE}:/var/lib/postgresql`, secretsVolume(":ro")],
	...more,
	// by the network: while it makes its first files it already answers inside
	healthcheck: looks(
		["pg_isready", "-q", "-h", "127.0.0.1", "-U", DB_NAME, "-d", DB_NAME],
		"60s",
	),
});

export const appService = (
	id: string,
	/** as compose writes it: a number, or a variable with its default */
	port: string,
	more: Service,
): Service => ({
	...ALWAYS,
	...more,
	volumes: [ownSecrets(id)],
	// this computer only: nobody on the same Wi-Fi can reach it
	ports: [`127.0.0.1:${port}:${PORT}`],
	depends_on: { [DATABASE]: { condition: "service_healthy" } },
	healthcheck: looks(
		[
			"node",
			"-e",
			`fetch('http://127.0.0.1:${PORT}/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))`,
		],
		"120s",
	),
});

export const databaseUrl = (password: string) =>
	`postgres://${DB_NAME}:${password}@${DATABASE}:5432/${DB_NAME}`;

/** The apps that come with Lifewright, for a copy that belongs to nobody yet. */
function neutralSet(entries: Entry[]) {
	const apps = entries.flatMap(({ module: m, origin, path }) =>
		origin === "apps" && m.app
			? [
					{
						id: m.id,
						name: m.name,
						path,
						port: `\${PORT_${m.id.toUpperCase()}:-${m.app.port}}`,
					},
				]
			: [],
	);
	return {
		services: {
			"first-start": {
				build: { context: ".", target: "first-start" },
				environment: {
					LIFEWRIGHT_WITHOUT_DOCKER: "${LIFEWRIGHT_WITHOUT_DOCKER:-}",
					// the folder where docker compose is typed, which compose gives itself
					LIFEWRIGHT_FOLDER: "${PWD:-}",
				},
				command: apps.map(
					(a) => `${a.id} http://127.0.0.1:${a.port} ${a.name}`,
				),
				network_mode: "none",
				volumes: [secretsVolume()],
			},
			[DATABASE]: databaseService({
				depends_on: {
					"first-start": { condition: "service_completed_successfully" },
				},
			}),
			...Object.fromEntries(
				apps.map(({ id, path, port }) => [
					id,
					appService(id, port, {
						build: { context: ".", args: { APP: path } },
						command: [
							"node",
							`--env-file=${SECRETS}/${APP_ENV}`,
							"server/index.mjs",
						],
						environment: {
							PUBLIC_URL: `http://127.0.0.1:${port}`,
							VAPID_SUBJECT: "mailto:nobody@example.com",
							APP_TZ: "${APP_TZ:-}",
							// nobody's set shows the demo; someone's own copy never does (apps/money/src/bank/provider.ts)
							...(id === "money" ? { BANK_PROVIDER: "mock" } : {}),
						},
					}),
				]),
			),
		},
		volumes: { [DATABASE]: {}, [SECRETS_VOLUME]: {} },
	};
}

const HEAD = `# Every app of apps/ with Docker alone: docker compose up
# The code to sign in is said once, at the first start. To read it later:
#   docker compose run --rm first-start code
# A phone is lost, or someone knows the code: another one, and what the one before opened is closed:
#   docker compose run --rm first-start code --new
#
# Written by \`pnpm lw compose\` from the module.json files. Do not change it here: a test compares the two.
# One database for all, a schema per app. To look inside:
#   docker compose exec database psql -U lifewright
# Nothing but the apps is open to this computer, and nothing at all to the others. To open more, or to give
# an app a key, write a compose.override.yaml: git ignores it.
# Another port: PORT_FOOD=3403 docker compose up. Another time zone than UTC: APP_TZ=Europe/Lisbon.
#
# Someone's own copy (their profile, their apps, their codes): pnpm lw start --docker
`;

/** Plain YAML: text that could be read as something else is between quotes. */
function yaml(value: Json, indent = ""): string {
	if (typeof value !== "object") {
		const text = String(value);
		const plain =
			typeof value !== "string" ||
			/^[a-z][\w./-]*(?:[ :][\w./-]+)*$/i.test(text);
		return ` ${plain ? text : JSON.stringify(text)}\n`;
	}
	const inside = Array.isArray(value)
		? value.map((v) => ["-", v] as const)
		: Object.entries(value).map(([k, v]) => [`${k}:`, v] as const);
	if (!inside.length) return " {}\n";
	const more = `${indent}  `;
	// the first line of an object in a list is on the line of its dash
	const after = (key: string, v: Json) =>
		key === "-" ? yaml(v, more).replace(`\n${more}`, " ") : yaml(v, more);
	return `\n${inside.map(([key, v]) => `${indent}${key}${after(key, v)}`).join("")}`;
}

export const composeText = (entries: Entry[]) =>
	`${HEAD}${yaml(neutralSet(entries))}`;

export function writeCompose(root = ROOT) {
	writeFileSync(
		join(root, COMPOSE_FILE),
		composeText(readRegistry(root).entries),
	);
}

export const readCompose = (root = ROOT) =>
	readFileSync(join(root, COMPOSE_FILE), "utf8");
