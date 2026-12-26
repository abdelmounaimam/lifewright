// The PSU context of the person in front of the app, for the bank's headers on attended calls. The IP
// comes from the same rule as the security side (clientIp of the frame), never from the leftmost
// X-Forwarded-For entry, which the client writes itself.

import { clientIp } from "@lifewright/app/server";

/** The PSU context of a request: client IP (127.0.0.1 when unknown) and user agent. */
export function psuOf(request: Request) {
	const ip = clientIp(request);
	return {
		ipAddress: ip === "local" ? "127.0.0.1" : ip,
		userAgent: request.headers.get("user-agent") ?? undefined,
	};
}
