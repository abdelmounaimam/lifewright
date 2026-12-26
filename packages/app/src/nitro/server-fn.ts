// On every path, before TanStack Start: a server function call without a session, or to a path that
// names no function, gets a plain answer instead of a 500 and a stack in the log.

import { serverFnMiddleware } from "@lifewright/platform/nitro";

import { currentServer } from "../server/current";

export default serverFnMiddleware((request) =>
	currentServer().gate.serverFnGuard(request),
);
