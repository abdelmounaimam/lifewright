import { Button } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { NavTabs } from "@lifewright/ui/nav-tabs";
import { PageHeader } from "@lifewright/ui/page-header";
import { getRouteApi } from "@tanstack/react-router";

import { DressingSwitch } from "#/components/dressing-switch";
import { ShareIcon } from "#/components/icons";
import { ShareHero, stageOutfits } from "#/components/share/share-showcase";
import { VoteLinkList, VoteTotals } from "#/components/share/vote-links";
import { VOTE_LIMITS } from "#/lib/contract";
import { useOutfits, useWaiting } from "#/lib/data";
import { useOpenSelectMode } from "#/lib/select-request";

/*
 * Friends: everything with others, apart from one's own outfits. Two pages under one segmented control: Votes (the
 * links and their results, /friends) and Stylists (who dresses whom, /friends/stylists). Each link has its own page
 * (/friends/votes/$id). The tab carries the count of what waits for an answer.
 */

/** Votes / Stylists, at the top of both pages. Routes, not state: Back and a reload keep the page. */
export function FriendsTabs() {
	const waiting = useWaiting();
	return (
		<NavTabs
			label="Friends"
			replace
			className="sm:w-80"
			items={[
				{ to: "/friends", label: "Votes", exact: true },
				{
					to: "/friends/stylists",
					label: "Stylists",
					badge: { count: waiting, label: `${waiting} waiting` },
				},
			]}
		/>
	);
}

/** Said on the pages of the links while the app answers on this computer only. */
export function NotOnline() {
	return (
		<p className="max-w-prose bg-tile p-4 text-sm">
			The app has no address on the internet yet, so a link opens on this
			computer only. Ask your assistant to put it online: links you made keep
			working.
		</p>
	);
}

const votes = getRouteApi("/_app/friends/");

/** Friends › Votes: one row per link, the totals above; the showcase before the first one. */
export function Friends() {
	const { links, online } = votes.useLoaderData();
	const outfits = useOutfits();
	const share = useOpenSelectMode();
	const byId = new Map(outfits.map((o) => [o.id, o]));
	const staged = stageOutfits(outfits);

	return (
		<>
			<PageHeader title="Friends" actions={<DressingSwitch />} />
			<div className="flex flex-col gap-6">
				<FriendsTabs />
				{!online && (links.length > 0 || staged.length > 0) && <NotOnline />}
				{links.length > 0 ? (
					<div className="flex max-w-3xl flex-col gap-3">
						<div className="flex items-center justify-between gap-3">
							<VoteTotals links={links} />
							<Button variant="ghost" onClick={share} className="shrink-0">
								<ShareIcon className="size-4" />
								Share outfits
							</Button>
						</div>
						<VoteLinkList links={links} byId={byId} />
					</div>
				) : staged.length > 0 ? (
					<ShareHero
						outfits={staged}
						onStart={share}
						eyebrow="Nothing shared yet"
						steps
					/>
				) : (
					<p className="max-w-prose text-sm text-muted-foreground">
						Nothing shared yet. Once you have the picture of an outfit, pick 1
						to {VOTE_LIMITS.outfits} of them on Outfits: friends swipe and vote
						without an account.{" "}
						<Link to="/" className="underline">
							Open the fitting room
						</Link>
					</p>
				)}
			</div>
		</>
	);
}
