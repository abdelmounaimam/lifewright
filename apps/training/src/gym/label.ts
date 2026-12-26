// Short labels for the days of a plan (week strip, Plan day pills). A label is never cut: the name
// as written when it fits, else a gym shorthand of it ("Shoulders" → "Delts", "Arms & Back" →
// "Arms"), and the label text shrinks a little (13px down to 11.5px) before any of that, so the name
// as written wins on a 375px phone and the shorthand is only for the narrowest (320px).

/** Font sizes of a label, in px: the usual one and the smallest still read at a glance. */
export const LABEL_PX = 13;
export const LABEL_MIN_PX = 11.5;
/** Without a measure (server render, tests): the longest label taken to fit, in characters. */
export const LABEL_CHARS = 8;

type Named = { id: string; name: string; short?: string };

// "Leg Day", "Pull Session A"; not "Day 1"
const FILLER = /\s(day|session|workout|training)\b(?!\s*\d)/gi;
const PHRASES: [RegExp, string][] = [
	[/\bupper body\b/gi, "Upper"],
	[/\blower body\b/gi, "Lower"],
	[/\bfull body\b/gi, "Full"],
];
const WORDS: Record<string, string> = {
	shoulders: "Delts",
	shoulder: "Delts",
	hamstrings: "Hams",
	hamstring: "Hams",
	quadriceps: "Quads",
	biceps: "Bis",
	triceps: "Tris",
	abdominals: "Abs",
	posterior: "Post",
};

const tidy = (s: string) =>
	s
		.replace(/\s+/g, " ")
		.replace(/\s+([&+/,])/g, " $1")
		.trim()
		.replace(/^[&+/,\s]+|[&+/,\s]+$/g, "");

/** A variant mark that ends the name ("Upper A", "Push 2"): kept when the label is cut down. */
const variant = (s: string) => /\s([A-Z]|\d{1,2})$/.exec(s)?.[1];

/**
 * The labels a day can take, from the name as written to the most compact. A plan made in conversation sets
 * `short` to the name itself, so a `short` equal to the name is no choice and the name is used.
 */
export function labelCandidates(name: string, short?: string): string[] {
	const given = short?.trim() && short.trim() !== name.trim() ? short : name;
	const base = tidy(given.replace(/\band\b/gi, "&"));
	const out = [base];
	const add = (s: string) => {
		const t = tidy(s);
		if (t && !out.includes(t)) out.push(t);
	};
	const noFiller = tidy(base.replace(FILLER, "")) || base;
	add(noFiller);
	let short1 = noFiller;
	for (const [re, to] of PHRASES) short1 = short1.replace(re, to);
	short1 = short1.replace(/[A-Za-z]+/g, (w) => WORDS[w.toLowerCase()] ?? w);
	add(short1);
	const v = variant(short1);
	// several parts ("Back & Biceps"): the first one, with the variant mark
	const parts = short1.split(/\s*[&+/,]\s*/).filter(Boolean);
	if (parts.length > 1) {
		const first = parts[0];
		add(v && variant(first) !== v ? `${first} ${v}` : first);
	}
	// still long: the first word, with the variant mark
	const word = short1.split(" ")[0];
	add(v && word !== v ? `${word} ${v}` : word);
	return out;
}

/**
 * One label per day: the first candidate that fits, the most compact one when none does. Two days
 * that would read the same go back to a fuller candidate, so every day stays told apart.
 */
export function dayLabels(
	days: Named[],
	fits: (text: string) => boolean = (t) => t.length <= LABEL_CHARS,
): Record<string, string> {
	const cands = days.map((d) => labelCandidates(d.name, d.short));
	const at = cands.map((c) => {
		const i = c.findIndex(fits);
		return i < 0 ? c.length - 1 : i;
	});
	for (let round = 0; round < 8; round++) {
		const seen = new Map<string, number[]>();
		cands.forEach((c, i) => {
			const key = c[at[i]].toLowerCase();
			seen.set(key, [...(seen.get(key) ?? []), i]);
		});
		let moved = false;
		for (const same of seen.values()) {
			if (same.length < 2) continue;
			for (const i of same)
				if (at[i] > 0) {
					at[i]--;
					moved = true;
				}
		}
		if (!moved) break;
	}
	return Object.fromEntries(days.map((d, i) => [d.id, cands[i][at[i]]]));
}

/**
 * The font size that fits a label in its room: 13px when it fits, smaller down to 11.5px (by quarter
 * pixels), null when it does not fit even then. `width` is the label's width at 13px.
 */
export function fitSize(width: number, room: number): number | null {
	if (width <= room) return LABEL_PX;
	const px = Math.floor(((LABEL_PX * room) / width) * 4) / 4;
	return px >= LABEL_MIN_PX ? px : null;
}
