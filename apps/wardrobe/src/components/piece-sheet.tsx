import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { useLast } from "@lifewright/ui/hooks";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { useState } from "react";

import { PieceForm } from "#/components/piece-form";
import { SheetTitle } from "#/components/sheet-title";
import type { Piece, PieceChange } from "#/lib/contract";
import { changePiece } from "#/rack/rack.functions";

/** The fields of a piece as they are: what an Undo writes back. */
const fieldsOf = (p: Piece): PieceChange => ({
	category: p.category,
	name: p.name,
	brand: p.brand,
	group: p.group,
	price: p.price,
	currency: p.currency,
	url: p.url,
	material: p.material,
	fit: p.fit,
	visual: p.visual,
	style: p.style,
	owned: p.owned,
	note: p.note,
	colours: p.colours,
});

/** A piece of the rack, to be corrected. */
export function PieceSheet({
	piece,
	onClose,
}: {
	/** null: closed */
	piece: Piece | null;
	onClose: () => void;
}) {
	const shown = useLast(piece);
	const { run, busy } = useWrite();
	const [changed, setChanged] = useState(false);
	const close = () => {
		setChanged(false);
		onClose();
	};
	return (
		<ResponsiveSheet
			open={piece !== null}
			onOpenChange={(open) => !open && close()}
			title={<SheetTitle>Correct it</SheetTitle>}
			dirty={changed}
			footer={
				<Button
					type="submit"
					form="piece-form"
					size="lg"
					className="w-full"
					disabled={busy || !changed}
				>
					{busy ? "Saving" : "Save"}
				</Button>
			}
		>
			{shown && (
				<PieceForm
					key={shown.id}
					form="piece-form"
					start={shown}
					onChanged={() => setChanged(true)}
					onSave={async (change) => {
						const done = await run(
							() =>
								changePiece({ data: { id: shown.id, change } }).then(
									() => true,
								),
							{
								success: "Saved",
								undo: () =>
									changePiece({
										data: { id: shown.id, change: fieldsOf(shown) },
									}),
							},
						);
						if (done) close();
					}}
				/>
			)}
		</ResponsiveSheet>
	);
}
