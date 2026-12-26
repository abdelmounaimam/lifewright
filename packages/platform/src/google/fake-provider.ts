// A fake OpenID provider for tests and the end to end script (scripts/google-e2e.mjs): real HTTP on a
// local port, so openid-client runs exactly as against Google. Never imported by an app.
//
//   const fake = await startFakeProvider({ clientId: "test-client", clientSecret: "test-secret" });
//   process.env.GOOGLE_ISSUER = fake.issuer;
//   fake.signInAs({ email: "me@example.com" });   // who "signs in" at the next authorization
//   fake.tamper({ aud: "someone-else" });         // the next ID token is wrong in this way
//   await fake.close();
//
// /.well-known/openid-configuration, /jwks, /authorize (redirects straight back with a code, no page),
// /token (client secret, single-use code, PKCE S256, then an RS256 ID token).

import crypto from "node:crypto";
import http from "node:http";

export type FakeAccount = {
	email: string;
	/** default true */
	email_verified?: boolean;
	/** default derived from the email */
	sub?: string;
	/** sent only when set (the "profile" scope's claims) */
	name?: string;
	picture?: string;
};

/** Ways the next ID token goes wrong (each used once, then forgotten). */
export type FakeTamper = {
	aud?: string;
	iss?: string;
	nonce?: string;
	/** already expired */
	expired?: boolean;
	/** signed with a key the provider does not publish */
	foreignKey?: boolean;
	/** the authorization endpoint answers with this error instead of a code */
	error?: string;
};

type Issued = {
	clientId: string;
	redirectUri: string;
	challenge: string;
	nonce: string | null;
	account: FakeAccount;
	tamper: FakeTamper;
};

const b64 = (v: string | Buffer) => Buffer.from(v).toString("base64url");

export async function startFakeProvider(o: {
	clientId: string;
	clientSecret: string;
	port?: number;
}) {
	const key = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
	const foreign = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
	const kid = "fake-key-1";
	let account: FakeAccount | null = null;
	let tamper: FakeTamper = {};
	const codes = new Map<string, Issued>();
	/** what the token endpoint was asked, for tests */
	const log: { tokenRequests: number; authorizeRequests: number } = {
		tokenRequests: 0,
		authorizeRequests: 0,
	};

	let issuer = "";

	function idToken(i: Issued) {
		const now = Math.floor(Date.now() / 1000);
		const t = i.tamper;
		const claims = {
			iss: t.iss ?? issuer,
			aud: t.aud ?? i.clientId,
			azp: i.clientId,
			sub: i.account.sub ?? `sub-${b64(i.account.email)}`,
			email: i.account.email,
			email_verified: i.account.email_verified ?? true,
			...(i.account.name !== undefined ? { name: i.account.name } : {}),
			...(i.account.picture !== undefined
				? { picture: i.account.picture }
				: {}),
			iat: t.expired ? now - 7200 : now,
			exp: t.expired ? now - 3600 : now + 3600,
			...(i.nonce !== null ? { nonce: t.nonce ?? i.nonce } : {}),
		};
		const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
		const body = b64(JSON.stringify(claims));
		const sig = crypto.sign(
			"sha256",
			Buffer.from(`${head}.${body}`),
			t.foreignKey ? foreign.privateKey : key.privateKey,
		);
		return `${head}.${body}.${b64(sig)}`;
	}

	const send = (
		res: http.ServerResponse,
		status: number,
		body: unknown,
		headers: Record<string, string> = {},
	) => {
		res.writeHead(status, {
			"content-type": "application/json",
			"cache-control": "no-store",
			...headers,
		});
		res.end(JSON.stringify(body));
	};

	async function readBody(req: http.IncomingMessage) {
		const chunks: Buffer[] = [];
		for await (const c of req) chunks.push(Buffer.from(c));
		return Buffer.concat(chunks).toString();
	}

	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", issuer);
		if (url.pathname === "/.well-known/openid-configuration")
			return send(res, 200, {
				issuer,
				authorization_endpoint: `${issuer}/authorize`,
				token_endpoint: `${issuer}/token`,
				jwks_uri: `${issuer}/jwks`,
				response_types_supported: ["code"],
				subject_types_supported: ["public"],
				id_token_signing_alg_values_supported: ["RS256"],
				scopes_supported: ["openid", "email"],
				code_challenge_methods_supported: ["S256"],
				token_endpoint_auth_methods_supported: [
					"client_secret_post",
					"client_secret_basic",
				],
			});
		if (url.pathname === "/jwks")
			return send(res, 200, {
				keys: [
					{
						...key.publicKey.export({ format: "jwk" }),
						kid,
						alg: "RS256",
						use: "sig",
					},
				],
			});
		if (url.pathname === "/authorize") {
			log.authorizeRequests++;
			const q = url.searchParams;
			const redirectUri = q.get("redirect_uri") ?? "";
			const state = q.get("state") ?? "";
			if (q.get("client_id") !== o.clientId || !redirectUri)
				return send(res, 400, { error: "invalid_request" });
			const back = new URL(redirectUri);
			if (state) back.searchParams.set("state", state);
			const t = tamper;
			tamper = {};
			if (t.error || !account) {
				back.searchParams.set("error", t.error ?? "access_denied");
			} else if (
				q.get("response_type") !== "code" ||
				q.get("code_challenge_method") !== "S256" ||
				!q.get("code_challenge") ||
				!(q.get("scope") ?? "").split(" ").includes("openid")
			) {
				back.searchParams.set("error", "invalid_request");
			} else {
				const code = b64(crypto.randomBytes(24));
				codes.set(code, {
					clientId: o.clientId,
					redirectUri,
					challenge: q.get("code_challenge") ?? "",
					nonce: q.get("nonce"),
					account,
					tamper: t,
				});
				back.searchParams.set("code", code);
			}
			res.writeHead(302, { location: back.href });
			return res.end();
		}
		if (url.pathname === "/token" && req.method === "POST") {
			log.tokenRequests++;
			const form = new URLSearchParams(await readBody(req));
			let id = form.get("client_id") ?? "";
			let secret = form.get("client_secret") ?? "";
			const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1];
			if (basic) {
				const [u, p] = Buffer.from(basic, "base64").toString().split(":");
				id = decodeURIComponent(u ?? "");
				secret = decodeURIComponent(p ?? "");
			}
			if (id !== o.clientId || secret !== o.clientSecret)
				return send(res, 401, { error: "invalid_client" });
			const code = form.get("code") ?? "";
			const issued = codes.get(code);
			// single use, like Google's: a replayed code is refused
			codes.delete(code);
			if (
				!issued ||
				form.get("grant_type") !== "authorization_code" ||
				form.get("redirect_uri") !== issued.redirectUri
			)
				return send(res, 400, { error: "invalid_grant" });
			const challenge = crypto
				.createHash("sha256")
				.update(form.get("code_verifier") ?? "")
				.digest("base64url");
			if (challenge !== issued.challenge)
				return send(res, 400, { error: "invalid_grant" });
			return send(res, 200, {
				access_token: b64(crypto.randomBytes(24)),
				token_type: "Bearer",
				expires_in: 3600,
				scope: "openid email",
				id_token: idToken(issued),
			});
		}
		send(res, 404, { error: "not_found" });
	});

	await new Promise<void>((resolve) =>
		server.listen(o.port ?? 0, "127.0.0.1", resolve),
	);
	const address = server.address();
	if (!address || typeof address === "string")
		throw new Error("fake provider: no port");
	issuer = `http://127.0.0.1:${address.port}`;

	return {
		issuer,
		log,
		/** who signs in at the next authorizations (null: the person cancels) */
		signInAs(a: FakeAccount | null) {
			account = a;
		},
		/** the next authorization's ID token goes wrong this way */
		tamper(t: FakeTamper) {
			tamper = t;
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}

export type FakeProvider = Awaited<ReturnType<typeof startFakeProvider>>;
