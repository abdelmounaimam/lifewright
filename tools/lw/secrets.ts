// The secrets of the apps on this computer: made here once, kept in .local/secrets.json, which git
// ignores and only this account can read. Nobody ever types or pastes one.

import { createECDH, randomBytes, randomInt } from "node:crypto";

import { readLocal, writeLocal } from "./local.ts";
import { ROOT } from "./shell.ts";

export type Secrets = {
	/** person label -> the code they sign in with, the same one in every app */
	codes: Record<string, string>;
	/** app id -> the key that signs its sessions */
	sessions: Record<string, string>;
	/** app id -> what opens its backups to this computer */
	backups: Record<string, string>;
	/** app id -> the settings it had online when this computer last took or gave its secrets */
	online: Record<string, string>;
	/** the keys that sign notifications */
	vapid: { publicKey: string; privateKey: string };
	/** the password of the database in Docker. It keeps the one of its first start */
	database: string;
};

const FILE = "secrets.json";
/** No letter or digit that looks like another one when read aloud or copied by hand. */
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";

/** Four groups of four: easy to type on a phone, about 79 bits. */
const newCode = () =>
	Array.from({ length: 4 }, () =>
		Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(
			"",
		),
	).join("-");

function newVapid() {
	const pair = createECDH("prime256v1");
	pair.generateKeys();
	return {
		publicKey: pair.getPublicKey("base64url"),
		// always 32 bytes: a key that starts with zeros comes back shorter
		privateKey: Buffer.from(
			pair.getPrivateKey("hex").padStart(64, "0"),
			"hex",
		).toString("base64url"),
	};
}

/**
 * Takes the secrets an app has online: this computer is a new one, or the app was changed from another. They
 * win over what this computer has: they are the ones people type.
 */
export function adoptSecrets(
	app: string,
	variables: Record<string, string | undefined>,
	settings: string,
	root = ROOT,
) {
	const mine = readLocal<Partial<Secrets>>(root, FILE, {});
	const {
		ACCESS_CODES: codes = "",
		SESSION_SECRET: session,
		BACKUP_TOKEN: backup,
		VAPID_PUBLIC_KEY: publicKey,
		VAPID_PRIVATE_KEY: privateKey,
	} = variables;
	const theirs = codes.split(",").flatMap((pair) => {
		const at = pair.indexOf(":");
		return at > 0 ? [[pair.slice(0, at), pair.slice(at + 1)]] : [];
	});
	const all: Partial<Secrets> = {
		codes: { ...mine.codes, ...Object.fromEntries(theirs) },
		sessions: { ...mine.sessions, ...(session && { [app]: session }) },
		backups: { ...mine.backups, ...(backup && { [app]: backup }) },
		online: { ...mine.online, [app]: settings },
		vapid: publicKey && privateKey ? { publicKey, privateKey } : mine.vapid,
		database: mine.database,
	};
	writeLocal(root, FILE, all);
}

/** Whether this computer has the secrets an app runs with online. */
export const hasSecretsOf = (app: string, settings: string, root = ROOT) =>
	readLocal<Partial<Secrets>>(root, FILE, {}).online?.[app] === settings;

/** The app now runs online with the secrets of this computer. */
export function secretsGiven(app: string, settings: string, root = ROOT) {
	const mine = readLocal<Partial<Secrets>>(root, FILE, {});
	writeLocal(root, FILE, {
		...mine,
		online: { ...mine.online, [app]: settings },
	});
}

/** The secrets of these people and apps. What exists never changes; what is missing is made. */
export function secretsFor(
	people: string[],
	apps: string[],
	root = ROOT,
): Secrets {
	const before = readLocal<Partial<Secrets>>(root, FILE, {});
	const secrets: Secrets = {
		codes: { ...before.codes },
		sessions: { ...before.sessions },
		backups: { ...before.backups },
		online: { ...before.online },
		vapid: before.vapid ?? newVapid(),
		database: before.database ?? randomBytes(24).toString("hex"),
	};
	for (const person of people) secrets.codes[person] ??= newCode();
	for (const app of apps) {
		secrets.sessions[app] ??= randomBytes(32).toString("base64url");
		secrets.backups[app] ??= randomBytes(32).toString("base64url");
	}
	if (JSON.stringify(before) !== JSON.stringify(secrets))
		writeLocal(root, FILE, secrets);
	return secrets;
}
