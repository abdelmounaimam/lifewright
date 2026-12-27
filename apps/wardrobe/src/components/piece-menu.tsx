import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { PieceSheet } from "#/components/piece-sheet";
import type { Piece } from "#/lib/contract";
import { useDressingFor, useStyling } from "#/lib/data";
import {
	changePiece,
	givePiece,
	putAway,
	readPieceAgain,
	removePiece,
	restorePiece,
} from "#/rack/rack.functions";

/**
 * The "…" menu of a piece, on its tile and its page: correct it, say it is owned, read its page again, put it away,
 * remove it. All of it can be undone, but for a copy given to someone, which is theirs. On the rack of someone they
 * dress, only a piece they added has one, and what it is to that person (owned, put away) is not in it.
 */
export function PieceMenu({
	piece,
	className,
	onRemoved,
}: {
	piece: Piece;
	className?: string;
	onRemoved?: () => void;
}) {
	const { run, busy } = useWrite();
	const { dressing } = useStyling();
	const guest = useDressingFor() !== null;
	const [editing, setEditing] = useState(false);
	if (!piece.mayChange) return null;

	const again = async () => {
		const read = await run(() => readPieceAgain({ data: { id: piece.id } }));
		if (!read) return;
		const { before, changed, problem } = read;
		if (problem) toast(problem);
		else if (!before) toast.success("Read again: nothing changed");
		else
			toast.success(`Read again: ${changed.join(", ")}`, {
				duration: 7000,
				action: {
					label: "Undo",
					onClick: () =>
						void run(
							() => changePiece({ data: { id: piece.id, change: before } }),
							{ success: "Back as it was" },
						),
				},
			});
	};
	const own = () =>
		run(
			() =>
				changePiece({
					data: { id: piece.id, change: { owned: !piece.owned } },
				}),
			{
				success: piece.owned ? "No longer marked as owned" : "Marked as owned",
				undo: () =>
					changePiece({
						data: { id: piece.id, change: { owned: piece.owned } },
					}),
			},
		);
	const away = () =>
		run(() => putAway({ data: { ids: [piece.id], away: !piece.away } }), {
			success: piece.away ? "Back on the rack" : "Put away",
			undo: () => putAway({ data: { ids: [piece.id], away: piece.away } }),
		});
	const remove = async () => {
		const done = await run(
			() => removePiece({ data: { id: piece.id } }).then(() => true),
			{
				success: "Piece removed",
				undo: () => restorePiece({ data: { id: piece.id } }),
				undone: "Piece back on the rack",
			},
		);
		if (done) onRemoved?.();
	};

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					aria-label={`More for ${piece.name}`}
					render={
						<Button
							variant="outline"
							size="icon"
							disabled={busy}
							className={cn(
								"bg-background/90 pointer-coarse:size-11 dark:bg-background/90 dark:hover:bg-muted",
								className,
							)}
						/>
					}
				>
					<EllipsisIcon className="size-4" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" sideOffset={4} className="w-60">
					<DropdownMenuItem onSelect={() => setEditing(true)}>
						Correct it
					</DropdownMenuItem>
					{!guest && (
						<DropdownMenuItem onSelect={() => void own()}>
							{piece.owned ? "I do not own it" : "I own it"}
						</DropdownMenuItem>
					)}
					{piece.url && (
						<DropdownMenuItem onSelect={() => void again()}>
							Read price and sizes again
						</DropdownMenuItem>
					)}
					{(guest ? [] : dressing).map((p) => (
						<DropdownMenuItem
							key={p.id}
							onSelect={() =>
								void run(
									() => givePiece({ data: { id: piece.id, to: p.id } }),
									{ success: `A copy is on the rack of ${p.name}` },
								)
							}
						>
							Put on the rack of {p.name}
						</DropdownMenuItem>
					))}
					<DropdownMenuSeparator />
					{!guest && (
						<DropdownMenuItem onSelect={() => void away()}>
							{piece.away ? "Put back on the rack" : "Put away"}
						</DropdownMenuItem>
					)}
					<DropdownMenuItem
						variant="destructive"
						onSelect={() => void remove()}
					>
						Remove
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<PieceSheet
				piece={editing ? piece : null}
				onClose={() => setEditing(false)}
			/>
		</>
	);
}
