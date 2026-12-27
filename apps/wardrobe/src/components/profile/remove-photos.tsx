import { useWrite } from "@lifewright/app/screen";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogActions,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@lifewright/ui/alert-dialog";
import { useState } from "react";

import { PHOTOS_GONE } from "#/lib/contract";

/**
 * Removing a photo of oneself is final and done at once, so it is asked first and has no Undo: nothing of the photo
 * waits on the server for someone to change their mind. Once done, the same place says where it can still be: too much
 * to read in a toast.
 */
export function RemovePhotosDialog({
	open,
	onOpenChange,
	title,
	remove,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	remove: () => Promise<unknown>;
}) {
	const { run, busy } = useWrite();
	const [gone, setGone] = useState(false);
	if (gone)
		return (
			<AlertDialog open onOpenChange={(now) => !now && setGone(false)}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{PHOTOS_GONE.gone}</AlertDialogTitle>
						<AlertDialogDescription>
							{PHOTOS_GONE.elsewhere}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogActions>
						<AlertDialogAction>Close</AlertDialogAction>
					</AlertDialogActions>
				</AlertDialogContent>
			</AlertDialog>
		);
	return (
		<AlertDialog open={open} onOpenChange={onOpenChange}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>
						It is final and done at once. A backup of an earlier day may still
						keep a copy.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogActions>
					<AlertDialogAction
						variant="destructive"
						data-agent-confirm={title.replace("?", "")}
						disabled={busy}
						onClick={() =>
							void run(() => remove().then(() => true)).then(
								(done) => done && setGone(true),
							)
						}
					>
						Remove
					</AlertDialogAction>
					<AlertDialogAction>Keep it</AlertDialogAction>
				</AlertDialogActions>
			</AlertDialogContent>
		</AlertDialog>
	);
}
