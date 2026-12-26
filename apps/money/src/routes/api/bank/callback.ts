import { createFileRoute } from "@tanstack/react-router";

import { BankError } from "#/bank/types";
import { server } from "#/server/app.server";
import { verifyState } from "#/server/finance/bank-state.server";
import { connectFailed } from "#/server/finance/bank.server";
import { psuOf } from "#/server/finance/client-ip";
import { connectBank } from "#/server/finance/service.server";

/** A query parameter fit for one log line: printable ASCII only, 80 characters at most. */
const loggable = (value: string) =>
	value
		.replace(/[^\x20-\x7e]/g, "")
		.trim()
		.slice(0, 80);

const redirect = (to: string) =>
	new Response(null, {
		status: 302,
		headers: { location: to, "cache-control": "no-store" },
	});

// The bank sends the person back here (?code&state, or ?error). The state must be ours, unexpired, and
// name the person signed in on this browser: a state alone is not enough, someone else could be sent the
// link of an account that is not theirs. The session cookie is SameSite=Lax: it comes with the bank's
// redirect. Then: the session, the demo rows purged
// on the first real connection, a long backfill (banks give more than 90 days of history only right after
// the authorisation), and back to Settings.
export const Route = createFileRoute("/api/bank/callback")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const url = new URL(request.url);
				const code = url.searchParams.get("code");
				const state = url.searchParams.get("state");
				const owner = verifyState(state ?? "");
				const signedIn = server.access.requestLabel(request);
				const error = url.searchParams.get("error");
				if (error || !code || !owner || signedIn !== owner) {
					// logged only when it concerns someone (a state of ours, or a session): an anonymous hit is
					// noise anyone can repeat, refused without a line
					if (owner || signedIn) {
						let reason = "another person's state";
						if (error) reason = `bank error ${JSON.stringify(loggable(error))}`;
						else if (!code) reason = "no code";
						else if (!owner) reason = "bad state";
						else if (!signedIn) reason = "nobody signed in";
						console.warn(`[bank] callback refused: ${reason}`);
					}
					if (code && owner && !signedIn)
						connectFailed(
							owner,
							new BankError(
								"config",
								"Your bank sent you back to a browser where you were not signed in here. Sign in there, then connect from there.",
							),
						);
					return redirect("/settings?bank=error");
				}
				const psu = psuOf(request);
				try {
					// the first real connection also purges the demo rows left from BANK_PROVIDER=mock
					const r = await connectBank(await server.as(owner), { code, psu });
					if (r.ok) connectFailed(owner, null);
					return redirect(`/settings?bank=${r.ok ? "connected" : "error"}`);
				} catch (err) {
					console.error(
						`[bank] ${owner}: callback failed`,
						err instanceof Error ? err.message : err,
					);
					return redirect("/settings?bank=error");
				}
			},
		},
	},
});
