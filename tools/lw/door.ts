// The door that an app keeps for this computer: /api/backup and /api/computer, opened by a token that only
// this computer has.

import { adoptFromServer } from "./railway.ts";
import { secretsFor } from "./secrets.ts";
import { Refusal, ROOT } from "./shell.ts";

const ANSWERS_WITHIN_MS = 5 * 60_000;

/** No answer at all: whether it was done is not known. */
export class Unreachable extends Refusal {}

/** What the app answered. A refusal of the app is a Refusal with its words. */
export async function askDoor(
	id: string,
	address: string,
	door: "backup" | "computer",
	root = ROOT,
	{ method = "GET", body }: { method?: string; body?: string } = {},
): Promise<string> {
	await adoptFromServer(id, root);
	const token = secretsFor([], [id], root).backups[id];
	let res: Response;
	let said: string;
	try {
		res = await fetch(`${address}/api/${door}`, {
			method,
			headers: { authorization: `Bearer ${token}` },
			body,
			signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
		});
		said = await res.text();
	} catch {
		throw new Unreachable(`${id} does not answer at ${address}.`);
	}
	if (res.ok) return said;
	let why = `it answered ${res.status}`;
	try {
		why = (JSON.parse(said) as { error: string }).error;
	} catch {
		// not an answer of the app
	}
	throw new Refusal(`${id}: ${why}`);
}
