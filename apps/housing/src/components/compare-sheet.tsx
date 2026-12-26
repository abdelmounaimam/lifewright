// Two homes side by side, line by line: what they cost, their size, how far, and what the person
// thought of each after the visit.

import { ReadError, useRead } from "@lifewright/app/screen";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { SelectField } from "@lifewright/ui/select-field";
import { SheetSkeleton } from "@lifewright/ui/sheet-skeleton";
import { useState } from "react";

import { getHome } from "#/housing/api.functions";
import type { HomeDetail, HomeRow } from "#/housing/contract";
import { duration } from "#/housing/text";

import { NotSaid, useTexts } from "./bits";
import { fitWords, MEANS, VERDICTS } from "./words";

export function CompareSheet({
	homes,
	onClose,
}: {
	homes: Pick<HomeRow, "id" | "name">[];
	onClose: () => void;
}) {
	const t = useTexts();
	const [ids, setIds] = useState([homes[0]?.id ?? "", homes[1]?.id ?? ""]);
	const [open, setOpen] = useState(true);
	// the names and the list change when anything is written: read again
	const {
		value: got,
		error,
		retry,
	} = useRead(
		ids.join(" "),
		() => Promise.all(ids.map((id) => getHome({ data: id }))),
		homes,
	);

	const money = (n: number | null) => (n === null ? null : t.money(n));
	const visited = (h: HomeDetail) =>
		h.visits.filter((v) => v.status === "done").at(-1);
	const LINES: [string, (h: HomeDetail) => React.ReactNode][] = [
		["Each month, of what is said", (h) => money(h.cost.monthly)],
		["The day of the keys", (h) => money(h.cost.moveIn)],
		["Not said", (h) => h.cost.notSaid.join(", ") || "Nothing"],
		["Surface", (h) => h.facts.surface !== null && t.area(h.facts.surface)],
		["Rooms", (h) => h.facts.rooms],
		["Place", (h) => h.facts.place],
		[
			"Travel time",
			(h) =>
				h.way &&
				`${duration(h.way.minutes)}, ${MEANS[h.way.means].toLowerCase()}`,
		],
		[
			"In a straight line",
			(h) => h.distanceKm !== null && t.distance(h.distanceKm),
		],
		["What you asked for", (h) => fitWords(h.fit)?.label],
		["You liked", (h) => visited(h)?.liked.join(", ")],
		["You did not", (h) => visited(h)?.disliked.join(", ")],
		[
			"Would you live there?",
			(h) => {
				const verdict = visited(h)?.verdict;
				return verdict && VERDICTS[verdict].label;
			},
		],
	];
	return (
		<ResponsiveSheet
			wide
			fill
			open={open}
			onOpenChange={(o) => {
				setOpen(o);
				// after the sheet has slid away
				if (!o) setTimeout(onClose, 300);
			}}
			title="Compare two homes"
		>
			<div className="flex flex-col gap-4">
				<div className="grid grid-cols-2 gap-3">
					{ids.map((id, i) => (
						<SelectField
							// the first and the second
							key={i === 0 ? "first" : "second"}
							aria-label={i === 0 ? "First home" : "Second home"}
							value={id}
							options={homes.map((h) => ({ value: h.id, label: h.name }))}
							onChange={(v) =>
								setIds((old) =>
									old.map((was, j) =>
										// the one that is there already changes sides
										j === i ? v : was === v ? (old[i] ?? "") : was,
									),
								)
							}
						/>
					))}
				</div>
				{got ? (
					<dl className="flex flex-col divide-y divide-border">
						{LINES.map(([label, of]) => (
							<div key={label} className="grid grid-cols-2 gap-x-3 py-2.5">
								<dt className="col-span-2 text-meta text-muted-foreground">
									{label}
								</dt>
								{got.map((h) => (
									<dd key={h.id} className="break-words text-body">
										{of(h) || <NotSaid />}
									</dd>
								))}
							</div>
						))}
					</dl>
				) : error ? (
					<ReadError error={error} onRetry={retry} />
				) : (
					<SheetSkeleton rows={6} />
				)}
			</div>
		</ResponsiveSheet>
	);
}
