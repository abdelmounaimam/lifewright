import type { SourceMeta } from "#/lib/protocol";

const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

/** 2024, 2024-05 or 2024-05-31: "May 2024", or the year when that is all that is known. */
export function formatDate(d: string | null) {
	if (!d) return "undated";
	const [y, m] = d.split("-");
	return `${(m && MONTHS[Number(m) - 1]) ?? ""} ${y}`.trim();
}

const TYPES: Record<string, string> = {
	video: "Video",
	article: "Article",
	book: "Book",
	document: "Document",
	notes: "Notes",
};
export const typeLabel = (s: SourceMeta) => TYPES[s.type] ?? "Source";

export function duration(ms: number) {
	const s = Math.max(1, Math.round(ms / 1000));
	if (s < 60) return `${s}s`;
	return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

export function clock(ms: number) {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
