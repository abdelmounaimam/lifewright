// One line of the log: name, state chip, quantity, kcal. Tap opens it (EntrySheet); on a phone, a
// swipe to the left shows Delete, and a long swipe deletes at once (the toast offers Undo). The brand
// follows the quantity only when the name does not already end with it. A day over a year back is
// read only: the row is plain text (no tap, no swipe). The row open in the desktop editor is marked.

import { ButtonBase } from "@lifewright/ui/button";
import { cn } from "@lifewright/ui/utils";
import { useRef, useState } from "react";

import { Nums } from "#/components/kit/nums";
import type { Entry } from "#/food/contract";
import { NBSP } from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { StateChip } from "./bits";
import { brandAfter, quickLine } from "./ops";

const REVEAL = 88; // px: the Delete button's width

export function EntryRow({
	entry,
	onOpen,
	onDelete,
	readOnly = false,
	selected = false,
}: {
	entry: Entry;
	onOpen: () => void;
	onDelete: () => void;
	/** a day the server no longer takes writes for: nothing to open or delete */
	readOnly?: boolean;
	/** open in Today's right column (desktop editor) */
	selected?: boolean;
}) {
	const format = useFormat();
	const { fmtQuantity, fmtEnergy, energyUnit } = format;
	const [dx, setDx] = useState(0);
	const [dragging, setDragging] = useState(false);
	const start = useRef<{
		x: number;
		y: number;
		base: number;
		axis: "x" | "y" | null;
	} | null>(null);
	const moved = useRef(false);
	const box = useRef<HTMLLIElement>(null);

	const onPointerDown = (e: React.PointerEvent) => {
		if (e.pointerType !== "touch") return;
		start.current = { x: e.clientX, y: e.clientY, base: dx, axis: null };
		moved.current = false;
	};
	const onPointerMove = (e: React.PointerEvent) => {
		const s = start.current;
		if (!s) return;
		const mx = e.clientX - s.x;
		const my = e.clientY - s.y;
		if (!s.axis) {
			if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
			s.axis = Math.abs(mx) > Math.abs(my) ? "x" : "y";
			if (s.axis === "x") {
				setDragging(true);
				(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
			}
		}
		if (s.axis !== "x") return;
		moved.current = true;
		setDx(Math.min(0, s.base + mx));
	};
	const onPointerUp = () => {
		const s = start.current;
		start.current = null;
		if (!s || s.axis !== "x") return;
		setDragging(false);
		const width = box.current?.offsetWidth ?? 360;
		if (dx < -width * 0.55) {
			setDx(-width);
			onDelete();
			return;
		}
		setDx(dx < -REVEAL / 2 ? -REVEAL : 0);
	};

	const quick = entry.source === "quick";
	// a quick add has no quantity: its line says what it is (never "Quick add" twice) and its protein
	const qty = quick
		? quickLine(format, entry)
		: fmtQuantity(entry.quantity, entry.unit, entry.servingLabel);
	const brand = brandAfter(entry.name, entry.brand);
	const body = (
		<>
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="line-clamp-2 text-body">{entry.name}</span>
				<span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-meta text-muted-foreground">
					<StateChip state={entry.state} />
					{/* one text, so the dot sits between single spaces */}
					<span className="min-w-0 truncate">
						<Nums>{qty}</Nums>
						{brand ? ` · ${brand}` : null}
					</span>
				</span>
			</span>
			<span className="amount shrink-0 text-body">
				{entry.estimated ? "≈" : ""}
				{fmtEnergy(entry.nutrients.kcal)}
				<span className="text-meta text-muted-foreground">
					{NBSP}
					{energyUnit}
				</span>
			</span>
		</>
	);
	if (readOnly)
		return (
			<li className="flex min-h-14 items-center gap-3 px-4 py-2.5 sm:px-5">
				{body}
			</li>
		);
	return (
		<li ref={box} className="relative overflow-hidden">
			{/* behind the row: Delete, shown by the swipe (touch only) */}
			<div
				className={cn(
					"absolute inset-y-0 right-0 flex items-stretch justify-end",
					dx === 0 && "invisible",
				)}
				style={{ width: Math.max(REVEAL, -dx) }}
			>
				<ButtonBase
					type="button"
					tabIndex={dx === 0 ? -1 : 0}
					data-agent-confirm="Deletes this entry from the log"
					onClick={onDelete}
					className="flex flex-1 items-center justify-end bg-destructive pr-6 font-medium text-body text-white"
				>
					Delete
				</ButtonBase>
			</div>
			<ButtonBase
				type="button"
				onClick={() => {
					if (moved.current) {
						moved.current = false;
						return;
					}
					if (dx !== 0) {
						setDx(0);
						return;
					}
					onOpen();
				}}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={onPointerUp}
				aria-current={selected || undefined}
				style={{
					transform: dx ? `translateX(${dx}px)` : undefined,
					touchAction: "pan-y",
				}}
				className={cn(
					"pressable relative flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left outline-none focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5",
					dx !== 0 && "bg-card",
					// the line open in the editor beside the list (desktop)
					selected && "bg-muted",
					!dragging && "transition-transform duration-200 ease-out",
				)}
			>
				{body}
			</ButtonBase>
		</li>
	);
}
