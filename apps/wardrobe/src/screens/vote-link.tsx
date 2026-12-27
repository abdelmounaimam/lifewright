import { plural } from "@lifewright/app/numbers";
import { Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import {
	getRouteApi,
	useCanGoBack,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";

import {
	LinkState,
	linkName,
	VoteLinkDetail,
} from "#/components/share/vote-links";
import { useOutfits } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { NotOnline } from "#/screens/friends";

const route = getRouteApi("/_app/friends/votes/$id");

/**
 * One link to vote (/friends/votes/$id): its title, Live or Closed, date and counts, then the link, the podium, the
 * outfits and the actions (components/share/vote-links). Back returns to the list where it was (the router restores
 * the scroll); without history, it opens the list.
 */
export function VoteLinkPage() {
	const { id } = route.useParams();
	const { links, online, origin } = route.useLoaderData();
	const outfits = useOutfits();
	const router = useRouter();
	const canGoBack = useCanGoBack();
	const navigate = useNavigate();
	const { shortDay } = useFormat();
	const c = links.find((x) => x.id === id);
	const byId = new Map(outfits.map((o) => [o.id, o]));
	const back = () =>
		canGoBack
			? router.history.back()
			: void navigate({ to: "/friends", replace: true });

	return (
		<>
			<PageHeader
				title={c ? linkName(c) : "Friends"}
				back="always"
				onBack={back}
				backLabel="Votes"
				actions={
					c && (
						<LinkState
							live={c.open}
							className={c.open ? undefined : "text-muted-foreground"}
						/>
					)
				}
			/>
			<div className="flex max-w-4xl flex-col gap-6">
				{!c ? (
					<p className="text-sm">
						This link does not exist any more.{" "}
						<Link to="/friends" replace className="underline">
							See your links
						</Link>
					</p>
				) : (
					<>
						<p className="caps text-muted-foreground tabular-nums">
							{shortDay(c.createdAt)} · {plural(c.views, "view")} ·{" "}
							{plural(c.voters, "vote")}
						</p>
						{!online && <NotOnline />}
						<VoteLinkDetail
							key={c.id}
							link={c}
							byId={byId}
							origin={origin}
							onRemoved={back}
						/>
					</>
				)}
			</div>
		</>
	);
}
