// The security headers on the responses TanStack Start never sees: static files, error pages. Pages get
// theirs, with a nonce, from src/start.ts.

import { securityPlugin } from "@lifewright/platform/nitro";
import { definePlugin } from "nitro";

import { currentServer } from "../server/current";

export default definePlugin((nitroApp) =>
	securityPlugin(() => currentServer().securityHeaders())(nitroApp),
);
