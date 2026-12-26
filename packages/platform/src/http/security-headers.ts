// The security headers of every response. One builder, two callers in each app: the request middleware
// of src/start.ts (pages, API routes, server functions: it knows the nonce of the page being rendered)
// and the Nitro response hook (securityPlugin: everything the middleware never sees, static assets,
// error pages). Pure. What differs between apps (images from elsewhere, the camera, WebAssembly) is
// the app's policy, given by its platform.server.ts.

export type SecurityPolicy = {
	/** relaxed for `vite dev` (inline scripts, the HMR websocket, no HSTS) */
	dev: boolean;
	/**
	 * img-src after 'self' data: blob: (default none): "https:" for any host, or the hosts photos come
	 * from, never proxied
	 */
	imgSrc?: string;
	/** script-src sources added outside dev ("'wasm-unsafe-eval'" for a WebAssembly barcode reader) */
	scriptSrcExtra?: readonly string[];
	/** the camera for this origin (a scanner); otherwise no page may ask for it */
	camera?: boolean;
	/**
	 * frame-src (default 'none'): the hosts whose players a page embeds, e.g.
	 * "https://www.youtube-nocookie.com https://www.youtube.com"
	 */
	frameSrc?: string;
};

/**
 * Content-Security-Policy.
 * - nonce: the page's nonce. TanStack Start puts it on its inline hydration scripts and React on its
 *   streaming ones (router `ssr.nonce`), next-themes on its theme script: production needs no
 *   'unsafe-inline' for scripts. A response with no page (an asset, JSON) gets `'self'` alone.
 * - style-src keeps 'unsafe-inline': React writes style attributes (chart sizes, progress widths) and a
 *   CSP nonce cannot cover an attribute.
 * - nothing from outside but what the policy names: no third-party script or font, and frames only
 *   from the hosts of frameSrc (none by default).
 */
export function contentSecurityPolicy(policy: SecurityPolicy, nonce?: string) {
	const extra = policy.scriptSrcExtra?.length
		? ` ${policy.scriptSrcExtra.join(" ")}`
		: "";
	const script = policy.dev
		? // Vite dev injects inline scripts without a nonce (the React refresh preamble, the dev styles
			// loader). A nonce next to 'unsafe-inline' would switch it off, so dev sends none.
			"'self' 'unsafe-inline'"
		: nonce
			? `'self' 'nonce-${nonce}'${extra}`
			: `'self'${extra}`;
	return [
		"default-src 'self'",
		`script-src ${script}`,
		"style-src 'self' 'unsafe-inline'",
		`img-src 'self' data: blob:${policy.imgSrc ? ` ${policy.imgSrc}` : ""}`,
		"font-src 'self' data:",
		// dev: the Vite HMR websocket
		`connect-src 'self'${policy.dev ? " ws: wss:" : ""}`,
		"worker-src 'self'",
		"manifest-src 'self'",
		`frame-src ${policy.frameSrc ?? "'none'"}`,
		"object-src 'none'",
		"frame-ancestors 'none'",
		"base-uri 'self'",
		"form-action 'self'",
	].join("; ");
}

export function securityHeaders(
	policy: SecurityPolicy,
	nonce?: string,
): Record<string, string> {
	return {
		"content-security-policy": contentSecurityPolicy(policy, nonce),
		"x-content-type-options": "nosniff",
		"referrer-policy": "strict-origin-when-cross-origin",
		"permissions-policy": `camera=(${policy.camera ? "self" : ""}), microphone=(), geolocation=()`,
		// production only: on localhost it would pin http://localhost to HTTPS for two years
		...(policy.dev
			? {}
			: {
					"strict-transport-security": "max-age=63072000; includeSubDomains",
				}),
	};
}

/** A fresh nonce for a page's inline scripts (18 random bytes, base64). */
export const newNonce = () =>
	btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
