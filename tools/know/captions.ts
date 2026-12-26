// Captions (.vtt, .srt) turned into text with a stamp every minute or so.

import { joinWords } from "@lifewright/core/knowledge/search";

import type { Block } from "./base.ts";
import { decodeEntities } from "./html.ts";

const TIMES =
	/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,]\d{1,3}[ \t]+-->[ \t]+(?:\d+:)?\d{1,2}:\d{2}[.,]\d/;
const EVERY_SECONDS = 60;

export const stampOf = (seconds: number) => {
	const two = (n: number) => String(n).padStart(2, "0");
	const [h, m, s] = [
		Math.floor(seconds / 3600),
		Math.floor(seconds / 60) % 60,
		seconds % 60,
	];
	return h ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
};

export function blocksOfCaptions(captions: string): Block[] {
	const blocks: { from: number; text: string }[] = [];
	// automatic captions roll: each line comes back while the next one is being said
	const rolling = /<c[.>]/.test(captions);
	let at: number | null = null;
	let last = "";
	for (const line of captions.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
		const times = TIMES.exec(line.trim());
		if (times) {
			at =
				Number(times[1] ?? 0) * 3600 + Number(times[2]) * 60 + Number(times[3]);
			continue;
		}
		// an empty line ends what is said; what is around (numbers, notes, styles) is not
		if (line === "") at = null;
		const said = decodeEntities(line.replace(/<[^>]*>/g, ""))
			// the machine writes what it hears in the middle of a sentence: [music], [applause]
			.replace(rolling ? /\[[^\]]{1,20}\]/g : /$^/, "")
			.replace(/\s+/g, " ")
			.trim();
		if (at === null || !said || (rolling && said === last)) continue;
		last = said;
		const block = blocks.at(-1);
		if (block && at < block.from + EVERY_SECONDS)
			block.text = joinWords(block.text, said);
		else blocks.push({ from: at, text: said });
	}
	return blocks.map(({ from, text }) => ({ place: stampOf(from), text }));
}

/**
 * Whether a machine translated this track. In real automatic captions each word has the moment it was
 * said; in a translated one the words of a line are spread evenly, because nobody said them.
 */
export function looksTranslated(captions: string) {
	let even = 0;
	let lines = 0;
	for (const line of captions.split("\n")) {
		const times = [...line.matchAll(/<(\d+):(\d+):(\d+\.\d+)>/g)].map(
			([, h, m, s]) => Number(h) * 3600 + Number(m) * 60 + Number(s),
		);
		if (times.length < 3) continue;
		const gaps = times.slice(1).map((t, i) => t - times[i]);
		lines++;
		if (Math.max(...gaps) - Math.min(...gaps) < 0.002) even++;
	}
	return lines >= 10 && even / lines > 0.8;
}
