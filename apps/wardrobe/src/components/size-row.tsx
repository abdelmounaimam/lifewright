import { cn } from "@lifewright/ui/utils";

import { stockOf } from "#/lib/colours";
import {
	type CategoryId,
	fittingSizes,
	type PieceColour,
	type SizeEntry,
	type SizeStock,
	type UserSizes,
} from "#/lib/contract";

const SAYS: Record<SizeStock, string> = {
	in_stock: "available",
	low: "few left",
	out: "out of stock",
	unknown: "stock unknown",
};

/** "W31 L32" → "31/32", "EU 42 2/3" → "42⅔": the shop label, shortened to fit a square. */
function short(label: string) {
	return label
		.replace(/^(EU|FR|Taille)\s+/i, "")
		.replace(/^W(\d{2})\s*L(\d{2})$/i, "$1/$2")
		.replace(/\s?1\/3$/, "⅓")
		.replace(/\s?2\/3$/, "⅔")
		.replace(/\s?1\/2$/, "½")
		.replace(/(\d)\s?inch$/i, "$1");
}

/**
 * Every size of a colour in shop order, as small squares: available sizes outlined, few left marked with a corner,
 * out of stock struck through. The person's own size is filled (or outlined when it is out).
 */
const RANK: Record<SizeStock, number> = {
	unknown: 0,
	out: 1,
	low: 2,
	in_stock: 3,
};

/**
 * Trousers sold by waist and length ("32/30", "32/32", "31/34") take one square per waist, with the best
 * stock over its lengths; the lengths stay in the tooltip.
 */
function byWaist(sizes: SizeEntry[]): SizeEntry[] {
	const waist = (s: SizeEntry) => /^W\d{2}$/.exec(s.norm ?? "")?.[0];
	const repeats = new Set(
		sizes.map(waist).filter((w, i, all) => w && all.indexOf(w) !== i),
	);
	if (repeats.size === 0) return sizes;
	const out: SizeEntry[] = [];
	for (const s of sizes) {
		const w = waist(s);
		const same =
			w && repeats.has(w) ? out.find((o) => o.norm === w) : undefined;
		if (same) {
			if (RANK[s.stock] > RANK[same.stock]) same.stock = s.stock;
			same.label += `, ${s.label}`;
		} else
			out.push(
				w && repeats.has(w) ? { label: s.label, norm: w, stock: s.stock } : s,
			);
	}
	return out;
}

const shown = (s: SizeEntry) =>
	s.label.includes(", ") && s.norm ? s.norm.slice(1) : short(s.label);

/**
 * One line for the tile (phones), in place of the whole row: the person's size and whether it is there.
 * "Your size 41 · 42 in stock", "Last sizes in your size" (an orange mark), "Out in your size" (red, struck square).
 * Nothing when the page gave no sizes, or the person's is not known.
 */
export function SizeLine({
	category,
	colour,
	mine,
	className,
}: {
	category: CategoryId;
	colour: Pick<PieceColour, "sizes"> | null | undefined;
	mine: UserSizes | null;
	className?: string;
}) {
	if (!colour) return null;
	const stock = stockOf(category, colour, mine);
	if (stock === "unknown") return null;
	let text: string;
	if (stock === "out") text = "Out in your size";
	else if (stock === "low") text = "Last sizes in your size";
	else {
		// The person's sizes that are there, as the shop writes them (shortened like the squares of the item page).
		const list = colour.sizes?.length && mine ? byWaist(colour.sizes) : [];
		const there = (mine ? fittingSizes(category, list, mine) : []).filter(
			(s) => s.stock === "in_stock" || s.stock === "low",
		);
		text = there.length
			? `Your size ${there.map(shown).join(" · ")} in stock`
			: "In stock in your size";
	}
	return (
		<p
			className={cn(
				"flex min-w-0 items-center gap-1.5 text-xs leading-4 tabular-nums",
				stock === "out" ? "text-destructive" : "text-foreground",
				className,
			)}
		>
			<span
				aria-hidden
				className={cn(
					"shrink-0",
					stock === "out"
						? "size-2 ring-1 ring-current ring-inset bg-[linear-gradient(to_top_right,transparent_calc(50%-0.75px),currentColor_calc(50%-0.75px),currentColor_calc(50%+0.75px),transparent_calc(50%+0.75px))]"
						: cn("size-1.5", stock === "low" ? "bg-caution-dot" : "bg-primary"),
				)}
			/>
			<span className="truncate">{text}</span>
		</p>
	);
}

export function SizeRow({
	category,
	sizes,
	mine,
	className,
}: {
	category: CategoryId;
	sizes: SizeEntry[] | undefined;
	mine: UserSizes | null;
	className?: string;
}) {
	if (!sizes?.length) return null;
	const list = byWaist(sizes);
	// The person's size, or the next waist up when the shop skips theirs (30, then 32).
	const theirs = new Set(mine ? fittingSizes(category, list, mine) : []);
	return (
		<ul className={cn("flex flex-wrap gap-1", className)} aria-label="Sizes">
			{list.map((s) => {
				const fits = theirs.has(s);
				const out = s.stock === "out";
				return (
					<li
						key={s.label}
						title={`${s.label}: ${SAYS[s.stock]}${fits ? " (your size)" : ""}`}
						aria-label={`${s.label}, ${SAYS[s.stock]}${fits ? ", your size" : ""}`}
						className={cn(
							"relative flex h-5 min-w-5 items-center justify-center overflow-hidden px-1 text-[10px] leading-none tabular-nums ring-1 ring-inset",
							out
								? "text-foreground/35 ring-foreground/10"
								: "ring-foreground/20",
							s.stock === "unknown" && "text-foreground/55",
							fits &&
								(out
									? "ring-foreground"
									: "bg-primary text-primary-foreground ring-foreground"),
						)}
					>
						{shown(s)}
						{s.stock === "low" && (
							<span
								aria-hidden
								className={cn(
									"absolute top-0 right-0 size-1.5",
									"bg-caution-dot",
								)}
							/>
						)}
						{out && (
							<span
								aria-hidden
								className="absolute inset-0 bg-[linear-gradient(to_top_right,transparent_calc(50%-0.5px),color-mix(in_srgb,var(--foreground)_35%,transparent)_calc(50%-0.5px),color-mix(in_srgb,var(--foreground)_35%,transparent)_calc(50%+0.5px),transparent_calc(50%+0.5px))]"
							/>
						)}
					</li>
				);
			})}
		</ul>
	);
}
