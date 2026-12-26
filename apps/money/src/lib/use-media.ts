// A media query as React state. On the server and the first client render it answers false, then the
// real value, so hydration never mismatches.

import { useEffect, useState } from "react";

export function useMedia(query: string) {
	const [match, setMatch] = useState(false);
	useEffect(() => {
		const mq = window.matchMedia(query);
		setMatch(mq.matches);
		const on = () => setMatch(mq.matches);
		mq.addEventListener("change", on);
		return () => mq.removeEventListener("change", on);
	}, [query]);
	return match;
}
