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
	/** the keys that sign notifications */
	vapid: { publicKey: string; privateKey: string };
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
 * Takes back the secrets of an app that is online: this computer is a new one, or lost its own. What this
 * computer already has wins.
 */
export function adoptSecrets(
	app: string,
	variables: Record<string, string | undefined>,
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
		codes: { ...Object.fromEntries(theirs), ...mine.codes },
		sessions: { ...(session && { [app]: session }), ...mine.sessions },
		backups: { ...(backup && { [app]: backup }), ...mine.backups },
		vapid:
			mine.vapid ??
			(publicKey && privateKey ? { publicKey, privateKey } : undefined),
	};
	writeLocal(root, FILE, all);
}

/** Whether this computer can open the backups of an app. */
export const hasSecretsOf = (app: string, root = ROOT) =>
	Boolean(readLocal<Partial<Secrets>>(root, FILE, {}).backups?.[app]);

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
		vapid: before.vapid ?? newVapid(),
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
