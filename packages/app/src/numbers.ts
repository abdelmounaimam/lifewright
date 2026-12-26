// A number as people type it: "12,5", "1 250.50", "1.250,50", "£1,250", "45k". What could be two numbers
// is none, so a form says it instead of saving another amount.

/** What a locale puts between thousands and before decimals; a space of any kind is " ". */
const marks = new Map<string, { group: string; decimal: string }>();
function marksOf(locale: string) {
	let m = marks.get(locale);
	if (!m) {
		const parts = new Intl.NumberFormat(locale, {
			numberingSystem: "latn",
		}).formatToParts(1_234_567.8);
		const of = (type: string) =>
			(parts.find((p) => p.type === type)?.value ?? "").replace(/[\s'’]/, " ");
		m = { group: of("group"), decimal: of("decimal") };
		marks.set(locale, m);
	}
	return m;
}

// "1 250", "1,250,000", and "12,50,000" as India writes it: one mark all along, three digits at the end
const GROUPED = /^[1-9]\d{0,2}([ .,])(?:\d{2,3}\1)*\d{3}$/;

/**
 * The number, or null when it is not one. A comma and a point both work for the decimals. "1,500" can be
 * read two ways: with `locale`, the mark that groups thousands there says which ("1,500" is 1500 in
 * English and 1.5 in French); without it, three digits after a mark are thousands. `decimals` is how
 * many may follow: a price has two, so "12.345" is a slip. No sign: a form asks for a figure, and its
 * words say the direction.
 */
export function parseNumber(
	typed: string,
	{ locale, decimals = Infinity }: { locale?: string; decimals?: number } = {},
): number | null {
	const [, text = "", k = ""] =
		/^(.*?) ?(k?)$/i.exec(
			typed
				.replace(/\p{Sc}/gu, "")
				.replace(/[\s'’]+/g, " ")
				.trim(),
		) ?? [];
	const here = locale === undefined ? null : marksOf(locale);
	const at = Math.max(text.lastIndexOf(","), text.lastIndexOf("."));
	const mark = text[at] ?? "";
	const once = text.indexOf(mark) === at;

	let whole = text;
	let part = "";
	const thousands =
		at < 0 ||
		(GROUPED.test(text) &&
			// twice, a mark groups; once, the locale says it, and "45.500k" is 45 thousand and a half
			(once ? !k && (!here || here.group === mark) : here?.decimal !== mark));
	if (!thousands) {
		whole = text.slice(0, at);
		part = text.slice(at + 1);
		// "1.250,50": two marks, and the last one is not what groups thousands here
		const other = GROUPED.exec(whole)?.[1];
		if (other === mark) return null;
		if (other && other !== " " && here?.group === mark) return null;
		if (!/^\d*$/.test(part) || (!k && part.length > decimals)) return null;
		if (!whole && part) whole = "0";
	}
	if (!/^\d+$/.test(whole) && !GROUPED.test(whole)) return null;
	const n = Number(`${whole.replace(/\D/g, "")}.${part || 0}`);
	return k ? Math.round(n * 1_000_000) / 1000 : n;
}

/** "1 day", "3 days"; `many` when it is not the word and an s. */
export const plural = (n: number, one: string, many = `${one}s`) =>
	`${n} ${n === 1 ? one : many}`;
