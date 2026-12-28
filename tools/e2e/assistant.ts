// An assistant, as an app sees it: connected over OAuth with the person's code, for the journeys of this folder.

import { createHash, randomBytes } from "node:crypto";

/** A connection of its own: the one kept from a server that was replaced is dead. */
const fresh = { connection: "close" };

/** An assistant registers once with an app and stays the same client: an app refuses who registers all the time. */
const registered = new Map<string, string>();

export async function connectTo(address: string, code: string) {
	const post = (path: string, body: BodyInit, headers = {}) =>
		fetch(`${address}${path}`, {
			method: "POST",
			redirect: "manual",
			headers: { origin: address, ...fresh, ...headers },
			body,
		});
	const json = { "content-type": "application/json" };
	const redirect_uri = "http://localhost:8976/callback";
	const register = async () => {
		const res = await post(
			"/oauth/register",
			JSON.stringify({
				client_name: "An assistant",
				redirect_uris: [redirect_uri],
				token_endpoint_auth_method: "none",
			}),
			json,
		);
		const { client_id } = (await res.json()) as { client_id: string };
		registered.set(address, client_id);
		return client_id;
	};
	const verifier = randomBytes(32).toString("base64url");
	const ask = (client_id: string) =>
		post(
			"/oauth/authorize",
			new URLSearchParams({
				response_type: "code",
				client_id,
				redirect_uri,
				state: "x",
				code_challenge: createHash("sha256")
					.update(verifier)
					.digest("base64url"),
				code_challenge_method: "S256",
				scope: "mcp",
				resource: `${address}/api/mcp`,
				access_code: code,
			}),
		);
	let client_id = registered.get(address) ?? (await register());
	let allowed = await ask(client_id);
	// a database that is another one, or an older one, does not know it
	if (!allowed.headers.has("location")) {
		client_id = await register();
		allowed = await ask(client_id);
	}
	const location = allowed.headers.get("location");
	if (!location)
		throw new Error(
			`no way in at ${address}: ${allowed.status} ${(await allowed.text()).slice(0, 300)}`,
		);
	const back = new URL(location);
	const tokens = (await (
		await post(
			"/oauth/token",
			new URLSearchParams({
				grant_type: "authorization_code",
				client_id,
				redirect_uri,
				code: back.searchParams.get("code") ?? "",
				code_verifier: verifier,
			}),
		)
	).json()) as { access_token: string };
	const call = async (method: string, params: object) => {
		const res = await post(
			"/api/mcp",
			JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
			{
				...json,
				accept: "application/json, text/event-stream",
				authorization: `Bearer ${tokens.access_token}`,
			},
		);
		return ((await res.json()) as { result: unknown }).result;
	};
	return {
		tools: async () =>
			(
				(await call("tools/list", {})) as { tools: { name: string }[] }
			).tools.map((t) => t.name),
		told: async () =>
			(
				(await call("initialize", {
					protocolVersion: "2025-06-18",
					capabilities: {},
					clientInfo: { name: "An assistant", version: "1" },
				})) as { instructions: string }
			).instructions,
		ask: async (name: string, args: object) =>
			(
				(await call("tools/call", { name, arguments: args })) as {
					content: { text: string }[];
				}
			).content
				.map((c) => c.text)
				.join("\n"),
	};
}
