// Turns the agent's internal vocabulary (ids of texts, citation tokens) into words a reader
// understands. Used by the activity timeline, where the agent's notes are shown as they are written.

import { type ReactNode, useEffect, useState } from "react";

import type { SourceMeta } from "./protocol";

const TOKEN =
	/\[\[([\p{L}\p{M}\p{N}_-]{1,140})(?:@(\d{1,3}:\d{2}(?::\d{2})?))?\]\]|(?<![\p{L}\p{N}_-])([\p{L}\p{M}\p{N}_-]{6,140})(?:#\d+)?(?![\p{L}\p{N}_-])/gu;

export function shortTitle(title: string, max = 48) {
	const clean = title.replace(/\s*[|(].*$/, "").trim() || title;
	return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export { cleanThinking } from "./thinking";

/** Replaces source ids and citation tokens with their titles. */
export function humanizeIds(
	text: string,
	lookup: (id: string) => SourceMeta | undefined,
): ReactNode[] {
	const out: ReactNode[] = [];
	let last = 0;
	let k = 0;
	for (const m of text.matchAll(TOKEN)) {
		const id = m[1] ?? m[3];
		const s = lookup(id);
		let rep: ReactNode = null;
		if (s) {
			rep = (
				<span key={k++} className="font-medium text-foreground/80">
					“{shortTitle(s.title)}”{m[2] ? ` at ${m[2]}` : ""}
				</span>
			);
		} else if (m[1]) {
			rep = m[2] ? `a video at ${m[2]}` : "a source";
		}
		if (rep === null) continue;
		// "the video at <id>" reads "“Title”", not "the video at “Title”"
		const before = text
			.slice(last, m.index)
			.replace(
				s
					? /\b(?:the |a |his |her |their )?(?:video|article)\s+(?:at|in|called|titled)?\s*$/i
					: /$^/,
				"",
			);
		out.push(before, rep);
		last = (m.index ?? 0) + m[0].length;
	}
	out.push(text.slice(last));
	return out;
}

/** True on devices with a real hover (mouse, trackpad); false on touch. */
export function useCanHover() {
	const [can, setCan] = useState(false);
	useEffect(() => {
		const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
		const on = () => setCan(mq.matches);
		on();
		mq.addEventListener("change", on);
		return () => mq.removeEventListener("change", on);
	}, []);
	return can;
}

/** Apple keyboards show ⌘ and ⇧ (read after mount, so server and client render the same first). */
export function useIsApple() {
	const [apple, setApple] = useState(false);
	useEffect(
		() =>
			setApple(
				/Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent),
			),
		[],
	);
	return apple;
}
