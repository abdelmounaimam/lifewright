// The one kind of video that can be shown inside the app. Everything else opens where it is.

/** The id of a YouTube video from its address, whatever its form; null for any other address. */
export function youtubeId(link: string): string | null {
	let url: URL;
	try {
		url = new URL(link);
	} catch {
		return null;
	}
	const host = url.hostname.replace(/^(?:www|m|music)\./, "");
	const id =
		host === "youtu.be"
			? url.pathname.slice(1)
			: host === "youtube.com"
				? (url.searchParams.get("v") ??
					/^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname)?.[1])
				: null;
	return id && /^[\w-]{6,20}$/.test(id) ? id : null;
}

/** "4:36" or "1:04:36": a place in a video, as opposed to a page or a chapter. */
export const isTime = (place: string) => /^\d{1,3}:\d{2}(:\d{2})?$/.test(place);
