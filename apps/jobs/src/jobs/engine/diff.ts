// The words that changed between a draft and what was sent.

export type Run = { op: "same" | "gone" | "new"; text: string };

/** Longer texts are compared by sentence: word by word would take the square of their length. */
const WORDS_MAX = 2500;

/** Runs of words that both have, that only the first has, that only the second has, in reading order. */
export function wordDiff(before: string, after: string): Run[] {
	if (before === after) return before ? [{ op: "same", text: before }] : [];
	const cut = (s: string, by: RegExp) => s.split(by).filter(Boolean);
	let a = cut(before, /(\s+)/);
	let b = cut(after, /(\s+)/);
	if (a.length > WORDS_MAX || b.length > WORDS_MAX) {
		a = cut(before, /(?<=[.!?\n])(\s+)/);
		b = cut(after, /(?<=[.!?\n])(\s+)/);
	}
	// the length of the longest common part of what follows i and j
	const w = b.length + 1;
	const common = new Uint16Array((a.length + 1) * w);
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			common[i * w + j] =
				a[i] === b[j]
					? common[(i + 1) * w + j + 1] + 1
					: Math.max(common[(i + 1) * w + j], common[i * w + j + 1]);
	const out: Run[] = [];
	const add = (op: Run["op"], text: string) => {
		const last = out.at(-1);
		if (last?.op === op) last.text += text;
		else out.push({ op, text });
	};
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			add("same", a[i]);
			i++;
			j++;
		} else if (
			j >= b.length ||
			(i < a.length && common[(i + 1) * w + j] >= common[i * w + j + 1])
		)
			add("gone", a[i++]);
		else add("new", b[j++]);
	}
	return out;
}
