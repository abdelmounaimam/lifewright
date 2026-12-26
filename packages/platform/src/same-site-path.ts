// Where to go after signing in (the sign-in page of each app). Pure and isomorphic: the page imports it.

/**
 * `redirect` resolved against this site, kept only when it stays on it ("//host", "/\host",
 * "https://host" all leave), and reduced to its path (one leading slash), query and hash. `hash` is the sign-in page's own
 * (#…): a signed-out deep link reaches /signin with its hash on the page, not in `redirect` (the server
 * never sees a hash), so it is carried over when `redirect` brings none.
 */
export function sameSitePath(
	redirect: string | undefined,
	origin: string,
	hash = "",
): string {
	if (!redirect) return "/";
	try {
		const url = new URL(redirect, origin);
		if (url.origin !== origin) return "/";
		const keep = url.hash || (hash && hash !== "#" ? hash : "");
		// one leading slash: a path that starts with "//" would read as another host wherever it is
		// resolved again ("/.//evil.example" resolves to the path "//evil.example")
		return `${url.pathname.replace(/^\/+/, "/")}${url.search}${keep}`;
	} catch {
		return "/";
	}
}
