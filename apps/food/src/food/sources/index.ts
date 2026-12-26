// The sources the data layer uses, and the licence lines the screens show (product sheet, Settings).
//   FOOD_SOURCE=off (Open Food Facts, also when unset or empty) | mock
// Ciqual has a single implementation (createCiqualSource): it reads a file shipped with the app.

import type { ProductSource } from "../contract";
import { createOutboundLimiter, type OutboundLimiter } from "./limiter";
import { createMockSource } from "./mock";
import { createOffSource, offUserAgent } from "./off";

export { createCiqualSource } from "./ciqual";
export { createOutboundLimiter, type OutboundLimiter } from "./limiter";
export { createMockSource } from "./mock";
export { createOffSource } from "./off";

export type ProductSourceKind = "mock" | "off";

type Env = Record<string, string | undefined>;

export interface ProductSourceDeps {
	fetch?: typeof fetch;
	/** App version for the User-Agent "Lifewright/<version>". */
	version?: string;
	/** Defaults to one limiter per process, shared by every source this module creates. */
	limiter?: OutboundLimiter;
	now?: () => Date;
}

let processLimiter: OutboundLimiter | null = null;

export function productSourceKind(env: Env): ProductSourceKind {
	const kind = (env.FOOD_SOURCE ?? "").trim().toLowerCase() || "off";
	if (kind !== "mock" && kind !== "off")
		throw new Error(
			`FOOD_SOURCE must be "mock" or "off", not "${env.FOOD_SOURCE}"`,
		);
	return kind;
}

export function createProductSource(
	env: Env,
	deps: ProductSourceDeps = {},
): ProductSource {
	if (productSourceKind(env) === "mock") return createMockSource();
	processLimiter ??= createOutboundLimiter();
	return createOffSource({
		fetch: deps.fetch,
		userAgent: offUserAgent(deps.version ?? "1.0"),
		limiter: deps.limiter ?? processLimiter,
		now: deps.now,
	});
}

export { ATTRIBUTION } from "./attribution";
