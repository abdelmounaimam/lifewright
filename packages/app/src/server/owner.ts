// Who is asking, inside a server function:
//
//   export const getEntries = createServerFn({ method: "GET" }).handler(async () =>
//     logOf(await server.as(currentOwner())).list(),
//   );
//
// The owner comes from the signed cookie of the request and from nowhere else: never from an argument.

import { SignedOut } from "@lifewright/platform/http";
import { getRequestHeader } from "@tanstack/react-start/server";

import { currentServer } from "./current";

/** The access label of the person signed in; throws "Sign in again." when nobody is. */
export function currentOwner(): string {
	const session = currentServer().access.readAccess(
		getRequestHeader("cookie") ?? null,
	);
	if (!session) throw new SignedOut();
	return session.label;
}
