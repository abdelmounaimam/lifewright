import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Input } from "@lifewright/ui/input";
import { Label } from "@lifewright/ui/label";
import { Link } from "@lifewright/ui/link";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useId, useState } from "react";

import { ArrowLeftIcon, CheckIcon } from "#/components/icons";
import { OutfitImage } from "#/components/outfit-image";
import { suggestOutfits } from "#/friends/friends.functions";
import { type DressedPerson, type Outfit, VOTE_LIMITS } from "#/lib/contract";
import { dressMyself, useStyling } from "#/lib/data";
import { setDressingFor } from "#/lib/dressing";
import { useFormat } from "#/lib/format";
import { useTabNavigate } from "#/lib/navigation";
import { cardViews, groupViews } from "#/lib/outfits";
import { OUTFIT_GRID } from "#/screens/skeletons";

/**
 * The outfits made for someone they dress, under a slim banner with the way back to their own. From here they make
 * another one for them, or pick some and suggest sharing them: only the person dressed makes a link.
 */
export function StyledForPerson({
	person,
	outfits,
}: {
	person: DressedPerson;
	outfits: Outfit[];
}) {
	const { name } = useViewer();
	const { day } = useFormat();
	const by = name ? `Styled by ${name}` : "Styled for you";
	const go = useTabNavigate();
	const groups = groupViews(outfits).map(cardViews);
	const [selecting, setSelecting] = useState(false);
	const [picked, setPicked] = useState<string[]>([]);
	const [title, setTitle] = useState("");
	const titleId = useId();
	const { run, busy } = useWrite();
	const styling = useStyling();
	const sent = styling.suggested
		.filter((s) => s.person.id === person.id)
		.slice(0, 3);

	const toggle = (id: string) =>
		setPicked((p) =>
			p.includes(id)
				? p.filter((x) => x !== id)
				: p.length < VOTE_LIMITS.outfits
					? [...p, id]
					: p,
		);
	const stop = () => {
		setSelecting(false);
		setPicked([]);
		setTitle("");
	};
	const dressThem = () => {
		setDressingFor(person.id);
		void go({ to: "/" });
	};
	const send = () =>
		void run(
			() =>
				suggestOutfits({
					data: {
						forOwner: person.id,
						outfitIds: picked,
						title: title.trim() || by,
					},
				}).then(() => true),
			{ success: `Sent to ${person.name}, who decides` },
		).then((sent) => sent && stop());

	return (
		<section
			aria-label={`Outfits for ${person.name}`}
			className="flex flex-col gap-6"
		>
			{/* The slim banner: whose outfits these are, and the way back to one's own. */}
			<div className="flex items-center justify-between gap-3 border border-foreground px-3 py-2.5 sm:px-4">
				<p className="wordmark min-w-0 text-lg break-words leading-tight sm:text-2xl">
					Outfits for {person.name}
				</p>
				<Button variant="ghost" onClick={dressMyself} className="shrink-0">
					<ArrowLeftIcon className="size-4" />
					Back to you
				</Button>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-3">
				<span className="text-xs text-muted-foreground">
					Made by you · only you and {person.name} see them
				</span>
				<div className="flex gap-2">
					{groups.length > 0 &&
						(selecting ? (
							<Button variant="outline" onClick={stop}>
								Cancel
							</Button>
						) : (
							<Button variant="outline" onClick={() => setSelecting(true)}>
								Suggest sharing
							</Button>
						))}
					<Button onClick={dressThem}>Dress {person.name}</Button>
				</div>
			</div>

			{groups.length === 0 ? (
				<p className="text-sm text-muted-foreground">
					Nothing yet. Dress {person.name} in the fitting room: the outfit is
					theirs.
				</p>
			) : (
				<div className={OUTFIT_GRID}>
					{groups.map((views) => {
						const o = views[0];
						if (!o) return null;
						const ready = o.status === "done";
						const on = picked.includes(o.id);
						return (
							<article key={o.id} className="flex min-w-0 flex-col gap-2">
								<div className="relative aspect-[2/3] overflow-hidden bg-tile">
									{selecting ? (
										<Toggle
											disabled={!ready}
											pressed={on}
											aria-label={on ? "Selected" : "Select this outfit"}
											onPressedChange={() => toggle(o.id)}
											className="block size-full disabled:opacity-40"
										>
											<OutfitImage outfit={o} />
										</Toggle>
									) : (
										<Link
											to="/outfits/$id"
											params={{ id: o.id }}
											className="block size-full"
										>
											<OutfitImage outfit={o} />
										</Link>
									)}
									{selecting && ready && (
										<span
											aria-hidden
											className={cn(
												"pointer-events-none absolute top-2 right-2 flex size-6 items-center justify-center ring-1 ring-foreground ring-inset",
												on ? "bg-primary text-primary-foreground" : "bg-card",
											)}
										>
											{on && <CheckIcon className="size-4" />}
										</span>
									)}
									{views.length > 1 && !selecting && (
										<span className="caps absolute top-2 right-2 bg-card px-1.5 py-0.5 tabular-nums">
											{views.length} views
										</span>
									)}
								</div>
								<div className="flex items-baseline justify-between gap-2">
									<span className="caps truncate">For {person.name}</span>
									<span className="text-xs text-muted-foreground tabular-nums">
										{views.some((v) => v.liked) && "♥"}
									</span>
								</div>
								<span className="text-xs text-muted-foreground">
									{day(o.createdAt)}
								</span>
							</article>
						);
					})}
				</div>
			)}

			{selecting && (
				<div className="flex flex-col gap-3 border border-foreground p-4">
					<p className="text-sm">
						{picked.length === 0
							? `Pick the outfits to suggest (up to ${VOTE_LIMITS.outfits}).`
							: `${picked.length} picked. ${person.name} decides: nothing is shared until they accept and publish it.`}
					</p>
					<div className="flex flex-col gap-1">
						<Label htmlFor={titleId} className="caps text-muted-foreground">
							Title
						</Label>
						<Input
							id={titleId}
							value={title}
							maxLength={VOTE_LIMITS.titleChars}
							onChange={(e) => setTitle(e.target.value)}
							placeholder={by}
						/>
					</div>
					<Button
						size="lg"
						disabled={picked.length === 0 || busy}
						onClick={send}
						className="self-start"
					>
						{busy
							? "Sending…"
							: `Suggest sharing${picked.length ? ` (${picked.length})` : ""}`}
					</Button>
				</div>
			)}

			{sent.length > 0 && (
				<ul className="flex flex-col gap-1 text-xs text-muted-foreground">
					{sent.map((s) => (
						<li key={s.id}>
							“{s.title}”, {s.outfits.length} outfit
							{s.outfits.length === 1 ? "" : "s"}:{" "}
							{s.status === "waiting"
								? `waiting for ${person.name}`
								: s.status === "accepted"
									? `accepted by ${person.name}`
									: "declined"}
						</li>
					))}
				</ul>
			)}
		</section>
	);
}
