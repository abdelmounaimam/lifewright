// The Cache-Control of the responses that carry none (the cachePlugin of nitro.server.ts sets it): the
// files that tell the phone a new version exists must never come from the HTTP cache. Nitro serves
// public files with an ETag and Last-Modified but no Cache-Control, which lets a browser guess a
// freshness of its own; hashed /assets keep their year.
// - /sw.js, /manifest.webmanifest: revalidated on every fetch (an unchanged file costs a 304)
// - pages: never stored. A page carries the data of the person signed in, and Back shows a stored one
//   without asking, to whoever has the browser then. Update and every launch get the HTML of the last build
// - server function answers (/_serverFn/, their GETs included): never stored anywhere, they are the data

const REVALIDATE = new Set(["/sw.js", "/manifest.webmanifest"]);

/** The Cache-Control a response without one gets, or null to leave it alone. Pure, for the tests. */
export function cacheControlFor(path: string, contentType: string | null) {
	if (REVALIDATE.has(path)) return "no-cache";
	if (path.startsWith("/_serverFn/")) return "private, no-store";
	if (contentType?.startsWith("text/html")) return "private, no-store";
	return null;
}
