import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Input } from "@lifewright/ui/input";
import { Label } from "@lifewright/ui/label";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { type ReactNode, useId, useState } from "react";

import {
	CollectionPacking,
	type CollectionPackingItem,
} from "#/components/collection-packing";
import { SheetTitle } from "#/components/sheet-title";
import { type Collection, COLLECTION_NAME_MAX } from "#/lib/contract";
import { useCollections } from "#/lib/data";
import {
	changeCollection,
	createCollection,
	removeCollection,
} from "#/outfits/outfits.functions";

/**
 * Name a new collection or rename one, in the library's sheet: a bottom drawer on a phone, a side panel on a desktop.
 */
export function CollectionNameDialog({
	collection,
	onCreated,
}: {
	collection?: Collection;
	onCreated?: (collection: Collection) => void;
}) {
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const id = useId();
	const { run, busy: pending } = useWrite();
	const onOpenChange = (value: boolean) => {
		if (!pending) {
			setOpen(value);
			if (value) setName(collection?.name ?? "");
		}
	};
	const title = collection ? "Rename collection" : "A place for your outfits";
	const description = collection
		? "Choose a new name for this collection."
		: "Group your looks by occasion, season, or whatever feels right. Only you can see them.";
	return (
		<>
			<Button
				variant={collection ? "outline" : "default"}
				aria-haspopup="dialog"
				onClick={() => onOpenChange(true)}
				className="self-start sm:self-end"
			>
				{collection ? "Rename" : "New collection"}
			</Button>
			<ResponsiveSheet
				open={open}
				onOpenChange={onOpenChange}
				title={<SheetTitle>{title}</SheetTitle>}
				description={description}
			>
				<form
					className="flex flex-col gap-4"
					onSubmit={(event) => {
						event.preventDefault();
						if (!name.trim() || pending) return;
						void run(
							() =>
								collection
									? changeCollection({ data: { id: collection.id, name } })
									: createCollection({ data: { name } }),
							collection
								? {
										success: "Renamed",
										undo: () =>
											changeCollection({
												data: { id: collection.id, name: collection.name },
											}),
									}
								: {
										success: "Collection created",
										undo: (made) => removeCollection({ data: { id: made.id } }),
									},
						).then((made) => {
							if (!made) return;
							setOpen(false);
							onCreated?.(made);
						});
					}}
				>
					<Label htmlFor={id} className="caps">
						Collection name
					</Label>
					<Input
						id={id}
						autoComplete="off"
						required
						maxLength={COLLECTION_NAME_MAX}
						value={name}
						onChange={(event) => setName(event.target.value)}
						placeholder="Workdays, Summer, Weekend…"
					/>
					<Button type="submit" disabled={!name.trim() || pending}>
						{pending
							? "Saving…"
							: collection
								? "Save name"
								: "Create collection"}
					</Button>
				</form>
			</ResponsiveSheet>
		</>
	);
}

/** Puts one or several outfits in a collection, or in a new one named in the same step. */
export function SaveToCollection({
	items,
	onSaved,
	disabled = false,
	className,
	children = "Add to collection",
}: {
	items: () => CollectionPackingItem[];
	onSaved?: () => void;
	disabled?: boolean;
	className?: string;
	children?: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const [packing, setPacking] = useState<{
		items: CollectionPackingItem[];
		name: string;
		saved: Promise<Collection | undefined>;
	} | null>(null);
	const id = useId();
	const collections = useCollections();
	const { run } = useWrite();
	const save = (collection?: Collection) => {
		const picked = items();
		if (!picked.length || packing) return;
		const ids = picked.map((item) => item.id);
		const fresh = collection
			? ids.filter((o) => !collection.outfitIds.includes(o))
			: ids;
		const saved = run(
			() =>
				collection
					? changeCollection({ data: { id: collection.id, add: fresh } })
					: createCollection({ data: { name, outfitIds: ids } }),
			{
				success: (made) => `Saved to ${made.name}`,
				undo: (made): Promise<unknown> =>
					collection
						? changeCollection({ data: { id: made.id, remove: fresh } })
						: removeCollection({ data: { id: made.id } }),
			},
		);
		// the cards stay where they are while their photos gather onto the album
		setPacking({ items: picked, name: collection?.name ?? name.trim(), saved });
		setOpen(false);
	};
	return (
		<>
			<Button
				variant="outline"
				aria-haspopup="dialog"
				className={className}
				disabled={disabled || Boolean(packing)}
				onClick={() => {
					setName("");
					setOpen(true);
				}}
			>
				{children}
			</Button>
			<ResponsiveSheet
				open={open}
				onOpenChange={(value) => !packing && setOpen(value)}
				title={<SheetTitle>Add to a collection</SheetTitle>}
				description="Keep outfits together in a collection. Only you can see it."
			>
				<div className="flex flex-col gap-5">
					{collections.length > 0 && (
						<div className="flex flex-col gap-2">
							{collections.map((collection) => (
								<Button
									key={collection.id}
									variant="outline"
									className="h-auto min-h-11 justify-between gap-4 whitespace-normal py-3 text-left"
									onClick={() => save(collection)}
								>
									<span className="min-w-0 break-words">{collection.name}</span>
									<span className="shrink-0 text-muted-foreground">
										{collection.outfitIds.length}
									</span>
								</Button>
							))}
						</div>
					)}
					<form
						className="flex flex-col gap-3"
						onSubmit={(event) => {
							event.preventDefault();
							if (name.trim()) save();
						}}
					>
						<Label htmlFor={id} className="caps">
							{collections.length ? "Or a new collection" : "A new collection"}
						</Label>
						<Input
							id={id}
							value={name}
							required
							autoComplete="off"
							maxLength={COLLECTION_NAME_MAX}
							onChange={(event) => setName(event.target.value)}
							placeholder="Workdays, Summer, Weekend…"
						/>
						<Button type="submit" disabled={!name.trim()}>
							Create and add
						</Button>
					</form>
				</div>
			</ResponsiveSheet>
			{packing && (
				<CollectionPacking
					{...packing}
					onClose={(collection) => {
						setPacking(null);
						if (collection) onSaved?.();
					}}
				/>
			)}
		</>
	);
}
