// The door that an app keeps for this computer: /api/backup, /api/computer and /api/knowledge, opened by a
// token that only this computer has.

import { adoptFromServer } from "./railway.ts";
import { secretsFor } from "./secrets.ts";
import { Refusal, ROOT } from "./shell.ts";

const ANSWERS_WITHIN_MS = 5 * 60_000;

/** No answer at all: whether it was done is not known. */
export class Unreachable extends Refusal {}

type Door =
	| "backup"
	| "backup?files"
	| "backup?earlier"
	| `backup?file=${string}`
	| "computer"
	| `computer?person=${string}`
	| "knowledge"
	| `knowledge?subject=${string}`;

/** What the app answered. A refusal of the app is a Refusal with its words. */
export async function askDoorBytes(
	id: string,
	address: string,
	door: Door,
	root = ROOT,
	{
		method = "GET",
		body,
	}: { method?: string; body?: string | Uint8Array<ArrayBuffer> } = {},
): Promise<Buffer> {
	await adoptFromServer(id, root);
	const token = secretsFor([], [id], root).backups[id];
	let res: Response;
	let said: Buffer;
	try {
		res = await fetch(`${address}/api/${door}`, {
			method,
			headers: { authorization: `Bearer ${token}` },
			body,
			signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
		});
		said = Buffer.from(await res.arrayBuffer());
	} catch {
		throw new Unreachable(`${id} does not answer at ${address}.`);
	}
	if (res.ok) return said;
	const [name] = door.split("?");
	let why =
		res.status === 404
			? `it has no /api/${name}. Either the version that runs is older than this copy (pnpm lw start ${id}, or pnpm lw deploy ${id} if it is online), or its code has no src/routes/api/${name}.ts: copy it from templates/app first`
			: `it answered ${res.status}`;
	try {
		why = (JSON.parse(said.toString()) as { error?: string }).error ?? why;
	} catch {
		// not an answer of the app
	}
	throw new Refusal(`${id}: ${why}`);
}

/** The same, as text. */
export const askDoor = async (
	...asked: Parameters<typeof askDoorBytes>
): Promise<string> => (await askDoorBytes(...asked)).toString();
