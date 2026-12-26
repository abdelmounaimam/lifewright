import { createFileRoute } from "@tanstack/react-router";

import { server } from "#/server/app.server";
import { signState } from "#/server/finance/bank-state.server";
import {
	connectFailed,
	providerFor,
	providerKindFor,
	simulateMockConsent,
} from "#/server/finance/bank.server";
import { psuOf } from "#/server/finance/client-ip";
import { financeOf } from "#/server/finance/service.server";

const redirect = (to: string) =>
	new Response(null, {
		status: 303,
		headers: { location: to, "cache-control": "no-store" },
	});

/** The page asks with fetch (Accept: application/json) and navigates itself: a form post that
 * redirects to the bank would be blocked by the CSP's form-action 'self'. A plain form post (no JS)
 * still gets the 303. */
const answer = (request: Request, to: string) =>
	request.headers.get("accept")?.includes("application/json")
		? Response.json({ url: to }, { headers: { "cache-control": "no-store" } })
		: redirect(to);

/** A form post from this app: the browser says same-origin, or (older browsers) the Origin is ours. A
 * link, an image or a form on another site cannot start a bank consent or a backfill. */
function fromThisApp(request: Request): boolean {
	const site = request.headers.get("sec-fetch-site");
	if (site) return site === "same-origin";
	const origin = request.headers.get("origin");
	if (!origin) return false;
	return (
		origin === server.config.baseUrl(request) ||
		origin === new URL(request.url).origin
	);
}

// "Connect" / "Reconnect" in Settings, a POST form. Enable Banking: off to the bank's
// authorisation with a signed state, back on /api/bank/callback. Demo: the consent is renewed and the
// data synced right away. GET changes nothing: it only goes back to Settings.
export const Route = createFileRoute("/api/bank/connect")({
	server: {
		handlers: {
			GET: () => redirect("/settings"),
			POST: async ({ request }) => {
				const owner = server.access.requestLabel(request);
				if (!owner) return redirect("/");
				if (!fromThisApp(request))
					return new Response("Forbidden", {
						status: 403,
						headers: { "cache-control": "no-store" },
					});
				try {
					const me = await server.as(owner);
					if ((await providerKindFor(me)) === "mock") {
						await simulateMockConsent(me);
						const r = await financeOf(me).syncAs("backfill", psuOf(request));
						return answer(
							request,
							`/settings?bank=${r.ok ? "connected" : "error"}`,
						);
					}
					const provider = await providerFor(me);
					const { url } = await provider.startAuth({
						redirectUrl: `${server.config.baseUrl(request)}/api/bank/callback`,
						state: signState(owner),
						psu: psuOf(request),
					});
					connectFailed(owner, null);
					return answer(request, url);
				} catch (err) {
					connectFailed(owner, err);
					console.error(
						`[bank] ${owner}: connect failed`,
						err instanceof Error ? err.message : err,
					);
					return answer(request, "/settings?bank=error");
				}
			},
		},
	},
});
