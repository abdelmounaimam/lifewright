import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { getRouteApi } from "@tanstack/react-router";

import { STYLIST_LIMITS } from "#/lib/contract";
import { useFormat } from "#/lib/format";
import { removeNote, restoreNote } from "#/stylist/stylist.functions";

const route = getRouteApi("/_app/profile");

/**
 * Profile › What the stylist knows: the taste notes the stylist wrote when the person told it a lasting preference,
 * each deletable with Undo. Read in every conversation, so this is where the person checks what it assumes.
 */
export function StylistNotes() {
	const { notes } = route.useLoaderData();
	const { run, busy } = useWrite();
	const { shortDay } = useFormat();

	return (
		<section className="flex flex-col gap-6">
			<div>
				<div className="flex items-baseline justify-between gap-3">
					<h2 className="caps">What the stylist knows</h2>
					{notes.length > 0 && (
						<span className="caps text-muted-foreground tabular-nums">
							{notes.length} / {STYLIST_LIMITS.notesMax}
						</span>
					)}
				</div>
				<p className="mt-1 max-w-prose text-sm text-muted-foreground">
					Lasting preferences it keeps from your conversations and reads in
					every new one. It never keeps your photos or your body figures.
				</p>
			</div>
			{notes.length === 0 ? (
				<p className="max-w-prose text-sm">
					Nothing yet. The stylist notes your lasting preferences here when you
					tell it, like a cut you never wear.
				</p>
			) : (
				<ul className="flex flex-col border-t border-foreground">
					{notes.map((n) => (
						<li
							key={n.id}
							className="flex items-center justify-between gap-4 border-b border-border py-3.5"
						>
							<div className="flex min-w-0 flex-col gap-0.5">
								<span className="text-sm break-words">{n.text}</span>
								<span className="text-xs text-muted-foreground tabular-nums">
									Noted {shortDay(n.createdAt)}
								</span>
							</div>
							<Button
								variant="outline"
								size="sm"
								disabled={busy}
								onClick={() =>
									void run(() => removeNote({ data: { id: n.id } }), {
										success: "Note deleted",
										undo: () => restoreNote({ data: { id: n.id } }),
										undone: "Note back",
									})
								}
								aria-label={`Delete the note: ${n.text}`}
								className="shrink-0"
							>
								Delete
							</Button>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}
