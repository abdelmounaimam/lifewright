// A media query as React state. On the server and the first client render it answers `ssr` (false by
// default), then the real value, so hydration never mismatches.

import { useEffect, useState } from "react";

export function useMedia(query: string, ssr = false) {
	const [match, setMatch] = useState(ssr);
	useEffect(() => {
		const mq = window.matchMedia(query);
		setMatch(mq.matches);
		const on = () => setMatch(mq.matches);
		mq.addEventListener("change", on);
		return () => mq.removeEventListener("change", on);
	}, [query]);
	return match;
}

/** The desktop layout (sidebar, side panels): 1024 px and wider, like the shell's `lg:`. */
export const useDesktop = () => useMedia("(min-width: 1024px)");
