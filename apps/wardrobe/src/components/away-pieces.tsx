import { plural } from "@lifewright/app/numbers";
import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { useState } from "react";

import { PieceImage } from "#/components/piece-image";
import { SheetTitle } from "#/components/sheet-title";
import { NoPhoto } from "#/components/slot-icons";
import { photosOf } from "#/lib/colours";
import { inColour, type Piece, SLOT_IDS, SLOTS, slotOf } from "#/lib/contract";
import { fullName } from "#/lib/format";
import { SIZES } from "#/lib/images";
import { putAway } from "#/rack/rack.functions";

/** Under a tab of the fitting room: the whole group leaves the rack at once, a season over. */
export function PutGroupAway({ label, ids }: { label: string; ids: string[] }) {
	const { run, busy } = useWrite();
	return (
		<Button
			variant="link"
			size="sm"
			disabled={busy}
			className="self-start px-0 text-muted-foreground"
			onClick={() =>
				void run(() => putAway({ data: { ids, away: true } }), {
					success: `${label} put away`,
					undo: () => putAway({ data: { ids, away: false } }),
					undone: "Back on the rack",
				})
			}
		>
			Put {ids.length === 1 ? "it" : `these ${ids.length}`} away
		</Button>
	);
}

/** The pieces put away: kept, off the rack, one tap from coming back. */
export function AwayPieces({ pieces }: { pieces: Piece[] }) {
	const [open, setOpen] = useState(false);
	const { run, busy } = useWrite();
	const back = (ids: string[]) =>
		void run(() => putAway({ data: { ids, away: false } }), {
			success: "Back on the rack",
			undo: () => putAway({ data: { ids, away: true } }),
			undone: "Put away again",
		});
	if (pieces.length === 0 && !open) return null;
	return (
		<>
			<Button
				variant="link"
				className="mt-10 self-start px-0 text-muted-foreground"
				onClick={() => setOpen(true)}
			>
				{plural(pieces.length, "piece")} put away
			</Button>
			<ResponsiveSheet
				open={open}
				onOpenChange={setOpen}
				title={<SheetTitle>Put away</SheetTitle>}
				description="Off the rack, and kept. Outfits that have them stay as they are."
			>
				{pieces.length === 0 ? (
					<p className="text-body text-muted-foreground">
						Everything is on the rack.
					</p>
				) : (
					<div className="flex flex-col gap-6">
						{SLOT_IDS.map((slot) => {
							const list = pieces.filter((p) => slotOf(p.category) === slot);
							if (list.length === 0) return null;
							return (
								<section key={slot} className="flex flex-col gap-1">
									<div className="flex items-center justify-between">
										<h3 className="caps">{SLOTS[slot].label}</h3>
										{list.length > 1 && (
											<Button
												size="sm"
												variant="link"
												disabled={busy}
												onClick={() => back(list.map((p) => p.id))}
											>
												All back
											</Button>
										)}
									</div>
									<ul>
										{list.map((p) => {
											const photo = photosOf(inColour(p))[0];
											return (
												<li
													key={p.id}
													className="flex items-center gap-3 border-b border-border py-2 last:border-0"
												>
													<span className="block size-14 shrink-0 bg-tile">
														{photo ? (
															<PieceImage
																photo={photo}
																sizes={SIZES.thumb}
																className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
															/>
														) : (
															<NoPhoto slot={slot} />
														)}
													</span>
													<span className="min-w-0 flex-1 truncate text-body">
														{fullName(p)}
													</span>
													<Button
														size="sm"
														variant="outline"
														disabled={busy}
														onClick={() => back([p.id])}
													>
														Put back
													</Button>
												</li>
											);
										})}
									</ul>
								</section>
							);
						})}
					</div>
				)}
			</ResponsiveSheet>
		</>
	);
}
