// The secrets of the apps on this computer: made here once, kept in .local/secrets.json, which git
// ignores and only this account can read. Nobody ever types or pastes one.

import { createECDH, randomBytes, randomInt } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { ROOT } from "./shell.ts";

export type Secrets = {
	/** person label -> the code they sign in with, the same one in every app */
	codes: Record<string, string>;
	/** app id -> the key that signs its sessions */
	sessions: Record<string, string>;
	/** the keys that sign notifications */
	vapid: { publicKey: string; privateKey: string };
};

const FILE = join(".local", "secrets.json");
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

/** The secrets of these people and apps. What exists never changes; what is missing is made. */
export function secretsFor(
	people: string[],
	apps: string[],
	root = ROOT,
): Secrets {
	const file = join(root, FILE);
	const before: Partial<Secrets> = existsSync(file)
		? (JSON.parse(readFileSync(file, "utf8")) as Secrets)
		: {};
	const secrets: Secrets = {
		codes: { ...before.codes },
		sessions: { ...before.sessions },
		vapid: before.vapid ?? newVapid(),
	};
	for (const person of people) secrets.codes[person] ??= newCode();
	for (const app of apps)
		secrets.sessions[app] ??= randomBytes(32).toString("base64url");
	const text = `${JSON.stringify(secrets, null, 2)}\n`;
	if (JSON.stringify(before) !== JSON.stringify(secrets)) {
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(`${file}.new`, text, { mode: 0o600 });
		renameSync(`${file}.new`, file);
	}
	return secrets;
}
