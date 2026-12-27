import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { Anchor, Link } from "@lifewright/ui/link";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useEffect, useState } from "react";

import {
	ChevronRightIcon,
	CloseIcon,
	CopyIcon,
	ShareIcon,
} from "#/components/icons";
import { OutfitImage } from "#/components/outfit-image";
import { OUTFIT_SIZES } from "#/components/outfit-photo";
import { METAL, Podium } from "#/components/share/podium";
import {
	changeVoteLink,
	removeVoteLink,
	restoreVoteLink,
	revokeVoteLink,
} from "#/friends/friends.functions";
import {
	defaultVoteTitle,
	type Outfit,
	type OutfitScore,
	PODIUM_STEPS,
	type PodiumStep,
	rankScores,
	VOTE_LIMITS,
	type VoteLink,
	type VoteLinks,
} from "#/lib/contract";
import { useFormat } from "#/lib/format";
import { copyLink, shareLink, shareUrl } from "#/lib/share";

/*
 * The links to vote on Friends › Votes. The list: one compact row per link (the leading outfit, the title, Live or
 * Closed, the votes), the totals on one quiet line above. A row opens the page of the link: its address to copy or
 * share again, the results as a podium (each outfit's share of likes and its points: gold 3, silver 2, bronze 1), the
 * outfits with a × to take one out, and Add outfits, Rename, Close, Remove.
 */

export const linkName = (c: VoteLink) =>
	c.title || defaultVoteTitle(c.outfitIds.length);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The ranking of the outfits of a link, and the leader once somebody voted. */
function ranking(c: VoteLink) {
	const ranked = rankScores(
		c.scores.filter((s) => c.outfitIds.includes(s.outfitId)),
	);
	return { ranked, leader: c.voters > 0 ? ranked[0] : undefined };
}

function Thumb({ outfit }: { outfit: Outfit | undefined }) {
	return outfit ? (
		<OutfitImage outfit={outfit} sizes={OUTFIT_SIZES.thumb} />
	) : (
		<span className="block size-full bg-tile" />
	);
}

/** Live (a green square that breathes) or Closed (grey). */
export function LinkState({
	live,
	className,
}: {
	live: boolean;
	className?: string;
}) {
	return (
		<span className={cn("caps inline-flex items-center gap-1.5", className)}>
			<span
				aria-hidden
				className={cn(
					"inline-block size-1.5",
					live ? "bg-[#12a150] motion-safe:animate-pulse" : "bg-[#aaa]",
				)}
			/>
			{live ? "Live" : "Closed"}
		</span>
	);
}

/** "2 live · 14 views · 9 votes": every link at once, one quiet line. */
export function VoteTotals({ links }: { links: VoteLink[] }) {
	const live = links.filter((c) => c.open).length;
	const views = links.reduce((s, c) => s + c.views, 0);
	const votes = links.reduce((s, c) => s + c.voters, 0);
	return (
		<p className="caps text-muted-foreground tabular-nums">
			{live} live · {plural(views, "view")} · {plural(votes, "vote")}
		</p>
	);
}

/** The links, live first, newest first within each. */
export function VoteLinkList({
	links,
	byId,
}: {
	links: VoteLink[];
	byId: Map<string, Outfit>;
}) {
	const sorted = [
		...links.filter((c) => c.open),
		...links.filter((c) => !c.open),
	];
	return (
		<ul className="flex flex-col border-t border-foreground">
			{sorted.map((c) => (
				<li key={c.id}>
					<VoteRow link={c} byId={byId} />
				</li>
			))}
		</ul>
	);
}

function VoteRow({
	link: c,
	byId,
}: {
	link: VoteLink;
	byId: Map<string, Outfit>;
}) {
	const live = c.open;
	const { leader } = ranking(c);
	const shown = byId.get(leader?.outfitId ?? c.outfitIds[0] ?? "");
	return (
		<Link
			to="/friends/votes/$id"
			params={{ id: c.id }}
			className="group flex items-center gap-3 border-b border-foreground/15 py-3 pr-1 transition-colors hover:bg-tile sm:gap-4 sm:px-2"
		>
			<span
				className={cn(
					"relative block h-[60px] w-10 shrink-0 overflow-hidden bg-tile",
					!live && "opacity-50",
				)}
			>
				<Thumb outfit={shown} />
				{leader && (
					<span
						aria-hidden
						className="absolute inset-x-0 top-0 h-[3px] "
						style={{ backgroundColor: METAL.gold }}
					/>
				)}
			</span>
			<span className="flex min-w-0 flex-1 flex-col gap-1">
				<span
					className={cn(
						"wordmark truncate text-[19px] leading-tight sm:text-xl",
						!live && "text-muted-foreground",
					)}
				>
					{linkName(c)}
				</span>
				<span className="caps flex items-center gap-2 text-muted-foreground tabular-nums">
					<LinkState
						live={live}
						className={live ? "text-foreground" : undefined}
					/>
					<span aria-hidden>·</span>
					<span>{plural(c.voters, "vote")}</span>
					<span aria-hidden className="max-sm:hidden">
						·
					</span>
					<span className="max-sm:hidden">
						{plural(c.outfitIds.length, "outfit")}
					</span>
				</span>
			</span>
			<ChevronRightIcon className="size-5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none" />
		</Link>
	);
}

// ---------- One link's page ----------

function ScoreCaption({ score }: { score: OutfitScore }) {
	return (
		<span className="caps tabular-nums">
			{score.likePct === null ? "No votes" : `${score.likePct}%`} ·{" "}
			{score.points} pts
		</span>
	);
}

/** Everything about one link under its heading. `onRemoved`: the page leaves once the link is gone. */
export function VoteLinkDetail({
	link: c,
	byId,
	origin,
	onRemoved,
}: {
	link: VoteLink;
	byId: Map<string, Outfit>;
	/** the address of the app on the internet; null: this computer only */
	origin: VoteLinks["origin"];
	onRemoved: () => void;
}) {
	const { run } = useWrite();
	const { shortDay } = useFormat();
	const change = (
		data: Omit<Parameters<typeof changeVoteLink>[0]["data"], "id">,
		undo: typeof data,
		success: string,
	) =>
		void run(() => changeVoteLink({ data: { id: c.id, ...data } }), {
			success,
			undo: () => changeVoteLink({ data: { id: c.id, ...undo } }),
		});
	const setRevoked = (revoked: boolean) =>
		void run(() => revokeVoteLink({ data: { id: c.id, revoked } }), {
			success: revoked ? "Link closed" : "Link open again",
			undo: () => revokeVoteLink({ data: { id: c.id, revoked: !revoked } }),
		});
	const remove = async () => {
		const done = await run(
			() => removeVoteLink({ data: { id: c.id } }).then(() => true),
			{
				success: "Link and votes removed",
				undo: () => restoreVoteLink({ data: { id: c.id } }),
				undone: "Link back",
			},
		);
		if (done) onRemoved();
	};
	const [mode, setMode] = useState<"idle" | "rename" | "add">("idle");
	const [title, setTitle] = useState(c.title ?? "");
	const [adding, setAdding] = useState<string[]>([]);
	const live = c.open;
	const { ranked } = ranking(c);
	const top =
		c.voters > 0 && c.outfitIds.length >= 2
			? ranked.slice(0, Math.min(3, c.outfitIds.length))
			: [];
	// never one already in it, nor one without its picture
	const candidates = [...byId.values()].filter(
		(o) => o.status === "done" && !c.outfitIds.includes(o.id),
	);
	const room = VOTE_LIMITS.outfits - c.outfitIds.length;
	// this computer's own address is known once the page runs
	const [here, setHere] = useState(origin ?? "");
	useEffect(() => setHere(origin ?? window.location.origin), [origin]);

	return (
		<div className="flex flex-col gap-7">
			{live && (
				<div className="flex items-center gap-1 overflow-hidden rounded-lg border p-1">
					<Anchor
						href={c.path}
						target="_blank"
						className="min-w-0 flex-1 truncate px-3 py-2.5 text-sm hover:underline"
					>
						{here.replace(/^https?:\/\//, "")}
						{c.path}
					</Anchor>
					<Button
						variant="ghost"
						size="icon-lg"
						aria-label="Copy the link"
						onClick={() => void copyLink(shareUrl(c.path, origin))}
					>
						<CopyIcon className="size-5" />
					</Button>
					<Button
						size="icon-lg"
						aria-label="Share the link"
						onClick={() => void shareLink(c.path, c.title, origin)}
					>
						<ShareIcon className="size-5" />
					</Button>
				</div>
			)}

			<p className="-mt-3 text-xs text-muted-foreground">
				{c.open
					? `Open until ${shortDay(c.endsAt)}. Friends see the pictures and the names and colours of the pieces${c.byName ? `, and that it is from ${c.byName}` : ""}. Nothing else.`
					: c.revokedAt
						? `Closed on ${shortDay(c.revokedAt)}: whoever opens it reads that it is closed.`
						: `Ended on ${shortDay(c.endsAt)}.`}
			</p>

			{top.length >= 2 ? (
				<section aria-label="Results" className="flex flex-col gap-4">
					<h2 className="caps text-muted-foreground">Results</h2>
					<Podium
						className="mx-auto w-full max-w-[460px]"
						steps={[...PODIUM_STEPS].slice(0, top.length)}
						places={top.map((s, i) => ({
							step: PODIUM_STEPS[i] as PodiumStep,
							content: (
								<Link
									to="/outfits/$id"
									params={{ id: s.outfitId }}
									aria-label={`Open the outfit in place ${i + 1}`}
									className="absolute inset-0 block"
								>
									<Thumb outfit={byId.get(s.outfitId)} />
								</Link>
							),
							caption: <ScoreCaption score={s} />,
						}))}
					/>
				</section>
			) : (
				<p className="caps text-muted-foreground">
					{live ? "No votes yet. Send the link to a few friends." : "No votes."}
				</p>
			)}

			<section
				aria-label="Outfits in this link"
				className="flex flex-col gap-3"
			>
				<h2 className="caps text-muted-foreground">
					{plural(c.outfitIds.length, "outfit")}
				</h2>
				<ul className="grid grid-cols-4 gap-x-3 gap-y-4 sm:grid-cols-6">
					{ranked.map((s) => (
						<li
							key={s.outfitId}
							className="relative flex min-w-0 flex-col gap-1"
						>
							<Link
								to="/outfits/$id"
								params={{ id: s.outfitId }}
								aria-label="Open the outfit"
								className="relative block aspect-[2/3] overflow-hidden"
							>
								<Thumb outfit={byId.get(s.outfitId)} />
							</Link>
							<span className="text-[11px] leading-tight tabular-nums">
								{s.likePct === null ? (
									"No votes"
								) : (
									<>
										<b>{s.likePct}%</b> liked
									</>
								)}
								{s.points > 0 && (
									<span className="block text-muted-foreground">
										{s.points} pts
									</span>
								)}
							</span>
							{live && c.outfitIds.length > 1 && (
								<Button
									variant="outline"
									size="icon-sm"
									aria-label="Take it out of the link"
									onClick={() =>
										change(
											{ remove: [s.outfitId] },
											{ add: [s.outfitId] },
											"Out of the link",
										)
									}
									className="absolute top-1 right-1 bg-background dark:bg-background dark:hover:bg-muted"
								>
									<CloseIcon className="size-3.5" />
								</Button>
							)}
						</li>
					))}
				</ul>
			</section>

			{mode === "rename" && (
				<form
					className="flex items-center gap-1 rounded-lg border p-1"
					onSubmit={(e) => {
						e.preventDefault();
						change(
							{ title: title.trim() || null },
							{ title: c.title },
							"Renamed",
						);
						setMode("idle");
					}}
				>
					<InputBase
						autoFocus
						value={title}
						maxLength={VOTE_LIMITS.titleChars}
						onChange={(e) => setTitle(e.target.value)}
						placeholder={defaultVoteTitle(c.outfitIds.length)}
						aria-label="Title"
						className="min-w-0 flex-1 bg-transparent px-2 py-2 text-base outline-none sm:text-sm"
					/>
					<Button variant="ghost" onClick={() => setMode("idle")}>
						Cancel
					</Button>
					<Button type="submit">Save</Button>
				</form>
			)}

			{mode === "add" && (
				<div className="flex flex-col gap-3">
					<p className="caps text-muted-foreground">
						Pick up to {room} more · {adding.length} picked
					</p>
					{candidates.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							Every outfit with a picture is already in it.
						</p>
					) : (
						<div className="grid max-h-[50vh] grid-cols-5 gap-2 overflow-y-auto sm:grid-cols-8">
							{candidates.map((o) => {
								const on = adding.includes(o.id);
								return (
									<Toggle
										key={o.id}
										pressed={on}
										onPressedChange={() =>
											setAdding((a) =>
												on
													? a.filter((x) => x !== o.id)
													: a.length < room
														? [...a, o.id]
														: a,
											)
										}
										className={cn(
											"relative aspect-[2/3] overflow-hidden",
											on
												? "ring-2 ring-foreground ring-offset-2"
												: "opacity-80",
										)}
									>
										<Thumb outfit={o} />
										{on && (
											<span className="caps absolute top-1 right-1 bg-primary px-1 text-primary-foreground">
												{adding.indexOf(o.id) + 1}
											</span>
										)}
									</Toggle>
								);
							})}
						</div>
					)}
					<div className="grid grid-cols-2 gap-2">
						<Button
							variant="outline"
							size="lg"
							onClick={() => {
								setMode("idle");
								setAdding([]);
							}}
							className="h-11"
						>
							Cancel
						</Button>
						<Button
							size="lg"
							disabled={!adding.length}
							onClick={() => {
								change(
									{ add: adding },
									{ remove: adding },
									"Added to the link",
								);
								setAdding([]);
								setMode("idle");
							}}
							className="h-11"
						>
							Add {adding.length || ""}
						</Button>
					</div>
				</div>
			)}

			{mode === "idle" && (
				<div className={cn("grid gap-2", live ? "grid-cols-3" : "grid-cols-2")}>
					{live ? (
						<>
							<Action disabled={room <= 0} onClick={() => setMode("add")}>
								Add outfits
							</Action>
							<Action
								onClick={() => {
									setTitle(c.title ?? "");
									setMode("rename");
								}}
							>
								Rename
							</Action>
							<Action destructive onClick={() => setRevoked(true)}>
								Close it
							</Action>
						</>
					) : (
						<>
							<Action
								onClick={() =>
									c.revokedAt
										? setRevoked(false)
										: change(
												{ days: VOTE_LIMITS.days },
												{ days: 1 },
												`Open for ${VOTE_LIMITS.days} days`,
											)
								}
							>
								Open again
							</Action>
							<Action destructive onClick={() => void remove()}>
								Remove
							</Action>
						</>
					)}
				</div>
			)}
		</div>
	);
}

function Action({
	children,
	onClick,
	disabled,
	destructive,
}: {
	children: React.ReactNode;
	onClick: () => void;
	disabled?: boolean;
	destructive?: boolean;
}) {
	return (
		<Button
			variant="outline"
			size="lg"
			disabled={disabled}
			onClick={onClick}
			className={cn(
				"h-12 pointer-coarse:h-12",
				destructive && "text-destructive",
			)}
		>
			{children}
		</Button>
	);
}
