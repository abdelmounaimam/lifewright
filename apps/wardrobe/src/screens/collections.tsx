import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { NavTabs } from "@lifewright/ui/nav-tabs";
import { PageHeader } from "@lifewright/ui/page-header";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useNavigate, useParams } from "@tanstack/react-router";
import { CheckIcon, FolderPlusIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { CollectionNameDialog } from "#/components/collection-dialogs";
import {
	CollectionPacking,
	type CollectionPackingItem,
} from "#/components/collection-packing";
import { Dock } from "#/components/dock";
import { OutfitImage } from "#/components/outfit-image";
import { OUTFIT_SIZES } from "#/components/outfit-photo";
import type { Collection, Outfit } from "#/lib/contract";
import { useCollections, useOutfits } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { coverOf } from "#/lib/images";
import {
	changeCollection,
	removeCollection,
	restoreCollection,
} from "#/outfits/outfits.functions";
import { OUTFIT_GRID } from "#/screens/skeletons";

/** The outfits of a collection that are still there, in the order they were put in. */
const outfitsOf = (collection: Collection, byId: Map<string, Outfit>) =>
	collection.outfitIds.flatMap((id) => byId.get(id) ?? []);
const lookCount = (count: number) =>
	`${count} ${count === 1 ? "outfit" : "outfits"}`;

/** All outfits / Collections, under the title of both pages: pages, not state. */
export function OutfitNavigation() {
	return (
		<NavTabs
			label="Outfit views"
			className="sm:w-80"
			items={[
				{ to: "/outfits", label: "All outfits", exact: true },
				{ to: "/outfits/collections", label: "Collections" },
			]}
		/>
	);
}

export function Collections() {
	const collections = useCollections();
	const outfits = useOutfits();
	const navigate = useNavigate();
	const byId = new Map(outfits.map((outfit) => [outfit.id, outfit]));
	return (
		<>
			<PageHeader
				title="Your collections"
				description="A little order for every version of you."
			/>
			<div className="flex flex-col gap-6">
				<OutfitNavigation />
				{/* In the page, not the header: the title keeps its room on a phone. */}
				<div className="self-start">
					<CollectionNameDialog
						onCreated={(collection) =>
							void navigate({
								to: "/outfits/collections/$id",
								params: { id: collection.id },
							})
						}
					/>
				</div>
				{collections.length ? (
					<div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">
						{collections.map((collection) => {
							const photos = outfitsOf(collection, byId).slice(0, 3);
							return (
								<Link
									key={collection.id}
									to="/outfits/collections/$id"
									params={{ id: collection.id }}
									className="group flex min-w-0 flex-col gap-3"
								>
									<div className="relative aspect-[4/5] overflow-hidden bg-muted">
										{photos.length ? (
											photos.map((outfit, i) => (
												<div
													key={outfit.id}
													className="absolute inset-[13%] border-[5px] border-background bg-background shadow-md transition-transform duration-300 motion-reduce:transition-none group-hover:-translate-y-1"
													style={{
														transform: `translateX(${(i - (photos.length - 1) / 2) * 14}%) rotate(${(i - (photos.length - 1) / 2) * 9}deg)`,
														zIndex: photos.length - i,
													}}
												>
													<OutfitImage
														outfit={outfit}
														sizes={OUTFIT_SIZES.thumb}
													/>
												</div>
											))
										) : (
											<div className="flex size-full items-center justify-center">
												<FolderPlusIcon
													className="size-10 text-muted-foreground"
													strokeWidth={1}
												/>
											</div>
										)}
										<span className="caps absolute bottom-3 left-3 z-10 bg-background px-2 py-1">
											Private
										</span>
									</div>
									<div>
										<h2 className="wordmark truncate text-2xl">
											{collection.name}
										</h2>
										<p className="mt-1 text-xs text-muted-foreground">
											{lookCount(outfitsOf(collection, byId).length)}
										</p>
									</div>
								</Link>
							);
						})}
					</div>
				) : (
					<div className="flex min-h-64 flex-col items-center justify-center gap-4 border border-border p-8 text-center">
						<FolderPlusIcon className="size-10" strokeWidth={1} />
						<h2 className="wordmark text-3xl">
							Make room for your favourites.
						</h2>
						<p className="max-w-sm text-sm text-muted-foreground">
							Create your first collection, then choose the outfits that belong
							together. Workdays, weekends, a whole new season.
						</p>
					</div>
				)}
			</div>
		</>
	);
}

function RemoveCollection({ collection }: { collection: Collection }) {
	const { run, busy } = useWrite();
	const navigate = useNavigate();
	return (
		<Button
			variant="ghost"
			disabled={busy}
			onClick={() =>
				void run(
					() =>
						removeCollection({ data: { id: collection.id } }).then(() => true),
					{
						success: "Collection removed, its outfits stay",
						undo: () => restoreCollection({ data: { id: collection.id } }),
						undone: "Collection back",
					},
				).then((done) => {
					if (done) void navigate({ to: "/outfits/collections" });
				})
			}
		>
			Remove
		</Button>
	);
}

export function CollectionDetail() {
	const { id } = useParams({ from: "/_app/outfits/collections/$id" });
	// A different collection starts with its own selection and animation state.
	return <CollectionContents key={id} id={id} />;
}

function CollectionContents({ id: collectionId }: { id: string }) {
	const collections = useCollections();
	const outfits = useOutfits();
	const { day } = useFormat();
	const collection = collections.find((c) => c.id === collectionId);
	const [adding, setAdding] = useState(false);
	const [existingAtStart, setExistingAtStart] = useState<string[]>([]);
	const [selected, setSelected] = useState<string[]>([]);
	const [packing, setPacking] = useState<{
		items: CollectionPackingItem[];
		name: string;
		saved: Promise<Collection | undefined>;
	} | null>(null);
	const { run, busy } = useWrite();
	const navigate = useNavigate();
	const byId = new Map(outfits.map((outfit) => [outfit.id, outfit]));
	const existing = new Set(existingAtStart);
	const shown = adding
		? outfits.filter(
				(outfit) =>
					(outfit.status === "done" || outfit.status === "flat") &&
					!existing.has(outfit.id),
			)
		: collection
			? outfitsOf(collection, byId)
			: [];
	const selectedSet = new Set(selected);
	const toggle = (outfit: Outfit) =>
		setSelected((ids) =>
			ids.includes(outfit.id)
				? ids.filter((id) => id !== outfit.id)
				: [...ids, outfit.id],
		);
	const pickedItems = (): CollectionPackingItem[] =>
		selected
			.flatMap((id) => byId.get(id) ?? [])
			.map((outfit) => ({
				id: outfit.id,
				el: document.querySelector<HTMLElement>(
					`[data-collection-outfit="${outfit.id}"]`,
				),
				src: coverOf(outfit),
			}));
	const stop = () => {
		setAdding(false);
		setSelected([]);
	};

	if (!collection)
		return (
			<>
				<PageHeader title="Collection not found" back="always" />
				<Link to="/outfits/collections" className="self-start underline">
					Back to collections
				</Link>
			</>
		);
	return (
		<>
			<PageHeader
				title={collection.name}
				back="always"
				onBack={() => void navigate({ to: "/outfits/collections" })}
				backLabel="Collections"
				description={
					<span className="caps">
						Private collection · {lookCount(outfitsOf(collection, byId).length)}
					</span>
				}
			/>
			<div className="flex flex-col gap-6">
				{!adding && (
					<div className="flex gap-2">
						<CollectionNameDialog collection={collection} />
						<RemoveCollection collection={collection} />
					</div>
				)}
				{adding ? (
					<div className="sticky top-[var(--header-h)] z-20 flex items-center justify-between gap-4 border-y border-border bg-background py-3">
						<div>
							<p className="caps">Choose outfits</p>
							<p className="text-xs text-muted-foreground" aria-live="polite">
								{lookCount(selected.length)} selected
							</p>
						</div>
						<Button variant="ghost" disabled={Boolean(packing)} onClick={stop}>
							Cancel
						</Button>
					</div>
				) : (
					<Button
						className="self-start"
						onClick={() => {
							setExistingAtStart(collection.outfitIds);
							setAdding(true);
						}}
					>
						<PlusIcon data-icon="inline-start" />
						Add outfits
					</Button>
				)}
				{shown.length ? (
					<div className={OUTFIT_GRID}>
						{shown.map((outfit) => (
							<article key={outfit.id} className="flex min-w-0 flex-col gap-2">
								{adding ? (
									<Toggle
										aria-label={`Select ${outfit.angle.replace("_", " ")} outfit from ${day(outfit.createdAt)}`}
										pressed={selectedSet.has(outfit.id)}
										onPressedChange={() => toggle(outfit)}
										className={cn(
											"relative aspect-[2/3] bg-muted text-left outline-offset-4",
											selectedSet.has(outfit.id) && "ring-2 ring-foreground",
										)}
									>
										<div
											data-collection-outfit={outfit.id}
											className="size-full"
										>
											<OutfitImage outfit={outfit} />
										</div>
										<span
											className={cn(
												"absolute top-2 right-2 flex size-7 items-center justify-center border border-foreground bg-background",
												selectedSet.has(outfit.id) &&
													"bg-foreground text-background",
											)}
										>
											{selectedSet.has(outfit.id) ? (
												<CheckIcon className="size-4" />
											) : null}
										</span>
									</Toggle>
								) : (
									<Link
										to="/outfits/$id"
										params={{ id: outfit.id }}
										className="block aspect-[2/3] bg-muted"
									>
										<OutfitImage outfit={outfit} />
									</Link>
								)}
								<p className="text-xs text-muted-foreground">
									{day(outfit.createdAt)} · {outfit.angle.replace("_", " ")}
								</p>
								{!adding && (
									<Button
										variant="ghost"
										className="justify-start px-0 text-muted-foreground"
										disabled={busy}
										onClick={() =>
											void run(
												() =>
													changeCollection({
														data: { id: collection.id, remove: [outfit.id] },
													}),
												{
													success: "Out of the collection",
													undo: () =>
														changeCollection({
															data: { id: collection.id, add: [outfit.id] },
														}),
												},
											)
										}
									>
										Remove from collection
									</Button>
								)}
							</article>
						))}
					</div>
				) : (
					<p className="py-12 text-center text-sm text-muted-foreground">
						{adding
							? "All your outfits are already here. Compose another in the fitting room."
							: "Your collection is ready. Add the outfits that belong here."}
					</p>
				)}
				{adding && (
					<Dock>
						<div className="dock bar flex items-center justify-between gap-4 px-4 py-3 sm:px-8">
							<span className="caps" aria-live="polite">
								{lookCount(selected.length)} selected
							</span>
							<Button
								disabled={!selected.length || Boolean(packing)}
								onClick={() => {
									const items = pickedItems();
									const add = [...selected];
									const saved = run(
										() =>
											changeCollection({ data: { id: collection.id, add } }),
										{
											success: `Saved to ${collection.name}`,
											undo: () =>
												changeCollection({
													data: { id: collection.id, remove: add },
												}),
										},
									);
									setPacking({ items, name: collection.name, saved });
								}}
							>
								Add {selected.length || ""} to collection
							</Button>
						</div>
					</Dock>
				)}
				{packing && (
					<CollectionPacking
						{...packing}
						onClose={(saved) => {
							setPacking(null);
							if (saved) stop();
						}}
					/>
				)}
			</div>
		</>
	);
}
