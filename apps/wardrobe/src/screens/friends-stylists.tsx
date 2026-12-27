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
import { Button } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import { useState } from "react";

import { DressingSwitch } from "#/components/dressing-switch";
import { ArrowRightIcon, CloseIcon } from "#/components/icons";
import { OutfitImage } from "#/components/outfit-image";
import { isPictured, OUTFIT_SIZES } from "#/components/outfit-photo";
import { WaitingForYou } from "#/components/styling-notices";
import { askStylist, endStyling } from "#/friends/friends.functions";
import type { DressedPerson, Outfit } from "#/lib/contract";
import { useStyledOutfits, useStyling } from "#/lib/data";
import { setDressingFor } from "#/lib/dressing";
import { useFormat } from "#/lib/format";
import { useTabNavigate } from "#/lib/navigation";
import { cardViews, groupViews } from "#/lib/outfits";
import { FriendsTabs } from "#/screens/friends";

/**
 * Friends › Stylists (/friends/stylists), both ways, in three blocks. "Waiting for you": outfits a stylist would show,
 * and people who ask (on top while there is any, since the tab's badge leads here). "Your stylists": who dresses you,
 * whom you asked, and the other people of this copy to ask. "People you dress": each with a few of the outfits you
 * made for them, Dress (the fitting room for them) and See all (Outfits in their mode).
 */
export function FriendsStylists() {
	const styling = useStyling();
	return (
		<>
			<PageHeader title="Friends" actions={<DressingSwitch />} />
			<div className="flex max-w-3xl flex-col gap-10">
				<FriendsTabs />
				<WaitingForYou styling={styling} />
				<YourStylists />
				<PeopleYouDress />
			</div>
		</>
	);
}

const ROW =
	"flex items-center justify-between gap-3 border-b border-foreground/10 py-3";

function YourStylists() {
	const { people, stylists, sent, dressing, received } = useStyling();
	const { run, busy } = useWrite();
	const { shortDay } = useFormat();
	const known = new Set([...stylists, ...sent].map((p) => p.id));
	const others = people.filter((p) => !known.has(p.id));
	const alone =
		people.length === 0 && stylists.length === 0 && dressing.length === 0;

	return (
		<section aria-labelledby="your-stylists" className="flex flex-col gap-4">
			<div className="flex flex-col gap-1">
				<h2 id="your-stylists" className="caps">
					Your stylists
				</h2>
				<p className="max-w-prose text-sm text-muted-foreground">
					Someone you ask picks outfits for you in their fitting room, and makes
					the pictures on you, within their own monthly limit. They never see
					your photos, your measurements or your other outfits. The outfits are
					yours.
				</p>
			</div>

			<ul className="flex flex-col border-t border-foreground/10">
				{stylists.map((s) => (
					<li key={s.linkId} className={ROW}>
						<span className="flex min-w-0 flex-col">
							<span className="caps truncate">{s.name}</span>
							<span className="text-xs text-muted-foreground">
								Dresses you since {shortDay(s.since)}
							</span>
						</span>
						<EndStyling
							linkId={s.linkId}
							label={`Stop ${s.name} dressing you`}
							title={`Stop ${s.name} dressing you?`}
							description={`${s.name} will no longer dress you. The outfits they made stay yours.`}
							done={`${s.name} no longer dresses you`}
						/>
					</li>
				))}
				{sent.map((s) => (
					<li key={s.linkId} className={ROW}>
						<span className="flex min-w-0 flex-col">
							<span className="caps truncate">{s.name}</span>
							<span className="text-xs text-muted-foreground">
								Asked on {shortDay(s.createdAt)}, waiting for an answer
							</span>
						</span>
						<RowAction
							label={`Take back what you asked ${s.name}`}
							disabled={busy}
							onClick={() =>
								void run(() => endStyling({ data: { linkId: s.linkId } }), {
									success: "Taken back",
									undo: () => askStylist({ data: { person: s.id } }),
									undone: "Asked again",
								})
							}
						/>
					</li>
				))}
				{others.map((p) => (
					<li key={p.id} className={ROW}>
						<span className="caps min-w-0 truncate">{p.name}</span>
						<Button
							variant="outline"
							size="sm"
							disabled={busy}
							onClick={() =>
								void run(() => askStylist({ data: { person: p.id } }), {
									success: `${p.name} reads it in Friends`,
								})
							}
						>
							Ask to dress you
						</Button>
					</li>
				))}
				{alone && received.length === 0 && (
					<li className="max-w-prose py-3 text-sm text-muted-foreground">
						You are alone in this copy of the app. Someone who gets their own
						sign in on it shows here, and you can ask each other. Your assistant
						can add them.
					</li>
				)}
			</ul>
		</section>
	);
}

function PeopleYouDress() {
	const { dressing, people } = useStyling();
	const outfits = useStyledOutfits();
	if (!people.length && !dressing.length) return null;
	return (
		<section aria-labelledby="you-dress" className="flex flex-col gap-4">
			<div className="flex flex-col gap-1">
				<h2 id="you-dress" className="caps">
					People you dress
				</h2>
				<p className="max-w-prose text-sm text-muted-foreground">
					You see their rack and their sizes, never their photos or
					measurements. A picture counts in your monthly limit, and each outfit
					is theirs.
				</p>
			</div>
			{dressing.length ? (
				<ul className="flex flex-col border-t border-foreground/10">
					{dressing.map((p) => (
						<li key={p.linkId}>
							<PersonRow
								person={p}
								outfits={outfits.filter((o) => o.styledFor?.id === p.id)}
							/>
						</li>
					))}
				</ul>
			) : (
				<p className="border-t border-foreground/10 py-3 text-sm text-muted-foreground">
					Nobody has asked you yet. When someone does, it shows here under
					Waiting for you.
				</p>
			)}
		</section>
	);
}

/** One person: name and count, a few of the outfits made for them, Dress and See all; the × leaves. */
function PersonRow({
	person,
	outfits,
}: {
	person: DressedPerson;
	outfits: Outfit[];
}) {
	const go = useTabNavigate();
	const groups = groupViews(outfits).map(cardViews);
	const shown = groups
		.map((views) => views.find(isPictured) ?? views[0])
		.slice(0, 4);

	const dress = () => {
		setDressingFor(person.id);
		void go({ to: "/" });
	};
	const seeAll = () => {
		setDressingFor(person.id);
		void go({ to: "/outfits" });
	};

	return (
		<div className="flex flex-col gap-3 border-b border-foreground/10 py-4">
			<div className="flex items-center justify-between gap-3">
				<p className="flex min-w-0 items-baseline gap-2">
					<span className="wordmark truncate text-xl leading-tight">
						{person.name}
					</span>
					<span className="caps shrink-0 text-muted-foreground tabular-nums">
						{groups.length} outfit{groups.length === 1 ? "" : "s"} by you
					</span>
				</p>
				<EndStyling
					linkId={person.linkId}
					label={`Stop dressing ${person.name}`}
					title={`Stop dressing ${person.name}?`}
					description="The outfits you made stay theirs, and you will not see them any more."
					done={`You no longer dress ${person.name}`}
				/>
			</div>
			{shown.length > 0 && (
				<div className="flex gap-1.5">
					{shown.map(
						(o) =>
							o && (
								<Link
									key={o.id}
									to="/outfits/$id"
									params={{ id: o.id }}
									aria-label={`Open an outfit of ${person.name}`}
									className="aspect-[2/3] w-16 shrink-0 overflow-hidden bg-tile sm:w-20"
								>
									<OutfitImage outfit={o} sizes={OUTFIT_SIZES.thumb} />
								</Link>
							),
					)}
				</div>
			)}
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
				<Button onClick={dress}>Dress {person.name}</Button>
				{groups.length > 0 && (
					<Button variant="ghost" onClick={seeAll}>
						See all
						<ArrowRightIcon className="size-4" />
					</Button>
				)}
			</div>
		</div>
	);
}

/** Asked before, for it takes two to take it back: the other person would have to say yes again. */
function EndStyling({
	linkId,
	label,
	title,
	description,
	done,
}: {
	linkId: string;
	label: string;
	title: string;
	description: string;
	done: string;
}) {
	const { run, busy } = useWrite();
	const [asking, setAsking] = useState(false);
	return (
		<>
			<RowAction
				label={label}
				disabled={busy}
				onClick={() => setAsking(true)}
			/>
			<AlertDialog open={asking} onOpenChange={setAsking}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{title}</AlertDialogTitle>
						<AlertDialogDescription>
							{description} To start again, one of you asks and the other says
							yes.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogActions>
						<AlertDialogAction
							variant="destructive"
							data-agent-confirm={title.replace("?", "")}
							onClick={() =>
								void run(() => endStyling({ data: { linkId } }), {
									success: done,
								})
							}
						>
							Stop
						</AlertDialogAction>
						<AlertDialogAction>Keep it</AlertDialogAction>
					</AlertDialogActions>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}

/** The one quiet action of a row: a small square cross, not a full button, so a list of rows stays calm. */
function RowAction({
	label,
	...props
}: { label: string } & React.ComponentProps<typeof Button>) {
	return (
		<Button
			variant="ghost"
			size="icon-lg"
			aria-label={label}
			title={label}
			className="shrink-0 text-muted-foreground"
			{...props}
		>
			<CloseIcon className="size-4" />
		</Button>
	);
}
