import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import { Input } from "@lifewright/ui/input";
import { Label } from "@lifewright/ui/label";
import { Link } from "@lifewright/ui/link";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { Spinner } from "@lifewright/ui/spinner";
import { useId, useState } from "react";

import { ArrowRightIcon, CopyIcon, ShareIcon } from "#/components/icons";
import { OutfitImage } from "#/components/outfit-image";
import { isPictured, OUTFIT_SIZES } from "#/components/outfit-photo";
import { SheetTitle } from "#/components/sheet-title";
import { ACTION } from "#/components/stylist/look-card";
import { PieceList, rowsOf } from "#/components/stylist/series-parts";
import { createVoteLink, getVoteLinks } from "#/friends/friends.functions";
import {
	COLLECTION_NAME_MAX,
	type Outfit,
	type StylistBlock,
	type VoteLink,
} from "#/lib/contract";
import { useCollections, useOutfitById } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { useFriendsName } from "#/lib/friends-name";
import { MakingNote, refusal, useMaking } from "#/lib/making";
import { copyLink, shareLink, shareUrl } from "#/lib/share";
import {
	createCollection,
	newTake,
	removeCollection,
} from "#/outfits/outfits.functions";

type Pick = Extract<StylistBlock, { type: "pick" }>;

/**
 * present_pick: the round converged on one outfit. Its picture, the stylist's reason, its pieces and total, then three
 * taps, none of them made for the person: keep it in a private collection (the name the stylist suggests, editable), a
 * fine take with its price, and a public link where friends vote.
 */
export function PickCard({ block }: { block: Pick }) {
	const outfit = useOutfitById(block.outfitId);
	return (
		<Card
			as="div"
			className="w-full min-w-0 gap-0 rounded-none border border-foreground py-0 ring-0"
			bodyClassName="p-0"
		>
			<div className="flex items-baseline justify-between gap-3 border-b border-foreground/10 px-4 py-3">
				<p className="caps">The pick</p>
				<p className="caps text-muted-foreground">Won the vote</p>
			</div>
			<div className="grid gap-4 p-4 sm:grid-cols-[220px_minmax(0,1fr)]">
				<div className="mx-auto w-full max-w-[260px] sm:max-w-none">
					{outfit && (
						<Link
							to="/outfits/$id"
							params={{ id: outfit.id }}
							className="relative block aspect-[2/3] w-full overflow-hidden bg-tile"
							aria-label="Open the outfit"
						>
							<OutfitImage outfit={outfit} sizes={OUTFIT_SIZES.card} />
						</Link>
					)}
				</div>
				<div className="flex min-w-0 flex-col gap-3">
					<p className="text-sm leading-relaxed">{block.why}</p>
					{outfit ? (
						<PieceList pieces={rowsOf(outfit)} />
					) : (
						<p className="text-sm text-muted-foreground">
							You removed this outfit.
						</p>
					)}
				</div>
			</div>
			{outfit && <PickActions outfit={outfit} name={block.collectionName} />}
		</Card>
	);
}

function PickActions({ outfit, name }: { outfit: Outfit; name: string }) {
	const [keeping, setKeeping] = useState(false);
	// Kept already (now or before a reload): the collection that holds it under the suggested name, or the one just made.
	const collections = useCollections();
	const [madeId, setMadeId] = useState<string | null>(null);
	const kept = collections.find(
		(c) =>
			c.id === madeId || (c.outfitIds.includes(outfit.id) && c.name === name),
	);
	const { money, busy, make, dialog, priceOf } = useMaking();
	const { usd } = useFormat();
	const cost = priceOf("high");
	const [takeId, setTakeId] = useState<string | null>(null);
	const pictured = isPictured(outfit);

	const { run, busy: sharing } = useWrite();
	const [byName] = useFriendsName();
	const [link, setLink] = useState<
		(VoteLink & { origin: string | null }) | null
	>(null);
	const askFriends = async () => {
		if (link) return void shareLink(link.path, link.title, link.origin);
		const made = await run(async () => {
			const created = await createVoteLink({
				data: { outfitIds: [outfit.id], title: name, byName },
			});
			const { origin } = await getVoteLinks();
			return { ...created, origin };
		});
		if (made) setLink(made);
	};

	return (
		<div className="flex flex-col gap-3 border-t border-foreground/10 p-4">
			<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
				<Button
					size="lg"
					variant="outline"
					onClick={() => setKeeping(true)}
					disabled={Boolean(kept)}
					className={ACTION}
				>
					{kept ? "Kept" : "Keep in a collection"}
				</Button>
				{pictured && refusal(money, cost) === null && (
					<Button
						size="lg"
						variant="outline"
						onClick={() =>
							make(
								() =>
									newTake({
										data: {
											kind: "again",
											id: outfit.id,
											quality: "high",
											agreedUsd: cost,
										},
									}),
								(take) => setTakeId(take.id),
							)
						}
						disabled={busy || takeId !== null}
						className={ACTION}
					>
						{busy && <Spinner aria-hidden />}
						Fine take · {usd(cost)}
					</Button>
				)}
				{pictured && (
					<Button
						size="lg"
						onClick={() => void askFriends()}
						disabled={sharing}
						className={ACTION}
					>
						{sharing ? (
							<Spinner aria-hidden />
						) : (
							<ShareIcon className="size-4" />
						)}
						{link ? "Send the link" : "Ask friends"}
					</Button>
				)}
			</div>
			{!pictured && <MakingNote price={cost} />}
			{dialog}

			{kept && (
				<p className="flex flex-wrap items-center gap-x-2 text-sm">
					In your collection <span className="font-medium">{kept.name}</span>
					<Link
						to="/outfits/collections/$id"
						params={{ id: kept.id }}
						className="caps flex items-center gap-1 underline-offset-4 hover:underline"
					>
						Open
						<ArrowRightIcon className="size-4" />
					</Link>
				</p>
			)}
			{takeId && <FineTake id={takeId} />}
			{link && (
				<p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
					<span>
						The link to vote is ready
						{link.origin ? "" : ", on this computer only for now"}
					</span>
					<Button
						variant="ghost"
						size="sm"
						onClick={() => void copyLink(shareUrl(link.path, link.origin))}
					>
						<CopyIcon className="size-4" />
						Copy
					</Button>
					<Link
						to="/friends/votes/$id"
						params={{ id: link.id }}
						className="caps underline-offset-4 hover:underline"
					>
						See the votes
					</Link>
				</p>
			)}

			<KeepDialog
				open={keeping}
				onOpenChange={setKeeping}
				name={name}
				outfitId={outfit.id}
				onKept={(id) => {
					setMadeId(id);
					setKeeping(false);
				}}
			/>
		</div>
	);
}

/** The take asked for: in its own small frame, then a link to it. */
function FineTake({ id }: { id: string }) {
	const outfit = useOutfitById(id);
	if (!outfit) return null;
	return (
		<div className="flex items-center gap-3">
			<span className="relative block aspect-[2/3] w-16 shrink-0 overflow-hidden bg-tile">
				{isPictured(outfit) ? (
					<OutfitImage outfit={outfit} sizes="64px" />
				) : outfit.status === "failed" ? null : (
					<span className="flex size-full items-center justify-center">
						<Spinner aria-hidden />
					</span>
				)}
			</span>
			<p className="flex flex-col gap-1 text-sm">
				{outfit.status === "failed"
					? (outfit.failure?.title ?? "The fine take failed.")
					: outfit.status === "done"
						? "Your fine take is ready."
						: "Making the fine take…"}
				<Link
					to="/outfits/$id"
					params={{ id }}
					className="caps flex w-fit items-center gap-1 underline-offset-4 hover:underline"
				>
					Open it
					<ArrowRightIcon className="size-4" />
				</Link>
			</p>
		</div>
	);
}

/** The name the stylist suggested, editable, then the private collection is made with this outfit. */
function KeepDialog({
	open,
	onOpenChange,
	name: suggested,
	outfitId,
	onKept,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	name: string;
	outfitId: string;
	onKept: (id: string) => void;
}) {
	const [name, setName] = useState(suggested);
	const id = useId();
	const { run, busy } = useWrite();
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={(value) => {
				if (busy) return;
				if (value) setName(suggested);
				onOpenChange(value);
			}}
			title={<SheetTitle>Keep this outfit</SheetTitle>}
			description="A private collection, only you can see it."
		>
			<form
				className="flex flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					if (!name.trim() || busy) return;
					void run(
						() =>
							createCollection({
								data: { name: name.trim(), outfitIds: [outfitId] },
							}),
						{
							success: (made) => `Kept in ${made.name}`,
							undo: (made) => removeCollection({ data: { id: made.id } }),
						},
					).then((made) => made && onKept(made.id));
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
				/>
				<Button type="submit" disabled={!name.trim() || busy}>
					{busy ? "Saving…" : "Create the collection"}
				</Button>
			</form>
		</ResponsiveSheet>
	);
}
