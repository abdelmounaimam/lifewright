import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { useNavigate } from "@tanstack/react-router";

import { OutfitImage } from "#/components/outfit-image";
import { OUTFIT_SIZES } from "#/components/outfit-photo";
import {
	answerInvitation,
	answerSuggestion,
} from "#/friends/friends.functions";
import type { Styling, Suggestion } from "#/lib/contract";

/**
 * Friends › Stylists, "Waiting for you": a stylist would show some of the outfits they made for me, someone asks me to
 * dress them. One tap each; the Friends tab and its Stylists segment carry the count.
 */
export function WaitingForYou({ styling }: { styling: Styling }) {
	const { run, busy } = useWrite();
	const suggestions = styling.suggestions.filter((s) => s.status === "waiting");
	const { received } = styling;
	if (!received.length && !suggestions.length) return null;

	const answer = (linkId: string, name: string, accept: boolean) =>
		void run(() => answerInvitation({ data: { linkId, accept } }), {
			success: accept ? `You dress ${name}` : `You said no to ${name}`,
		});

	return (
		<section aria-labelledby="waiting" className="flex flex-col gap-3">
			<h2 id="waiting" className="caps flex items-center gap-2">
				Waiting for you
				<span className="flex h-4 min-w-4 items-center justify-center bg-primary px-1 text-[9px] leading-none font-bold text-primary-foreground tabular-nums">
					{received.length + suggestions.length}
				</span>
			</h2>
			<ul className="flex flex-col gap-3">
				{suggestions.map((s) => (
					<li key={s.id}>
						<SuggestionCard suggestion={s} />
					</li>
				))}
				{received.map((r) => (
					<li
						key={r.linkId}
						className="flex flex-col gap-3 border border-foreground p-4"
					>
						<p className="text-sm">
							<span className="caps">{r.name}</span> asks you to dress them.
							<span className="text-muted-foreground">
								{" "}
								You would see their rack and their sizes, never their photos or
								measurements; the pictures count in your monthly limit and the
								outfits are theirs.
							</span>
						</p>
						<div className="flex gap-2">
							<Button
								disabled={busy}
								onClick={() => answer(r.linkId, r.name, true)}
							>
								Accept
							</Button>
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => answer(r.linkId, r.name, false)}
							>
								Decline
							</Button>
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}

/** "Robin wants to share 3 outfits": the first pictures, the title, Accept or Decline. Only I send it, afterwards. */
function SuggestionCard({ suggestion }: { suggestion: Suggestion }) {
	const { run, busy } = useWrite();
	const navigate = useNavigate();
	const { outfits, person, title } = suggestion;
	const n = outfits.length;

	const answer = async (accept: boolean) => {
		const r = await run(
			() => answerSuggestion({ data: { id: suggestion.id, accept } }),
			{
				success: accept
					? "A link to vote is ready"
					: "Declined. The outfits stay yours",
			},
		);
		if (r?.link)
			void navigate({ to: "/friends/votes/$id", params: { id: r.link.id } });
	};

	return (
		<article className="flex flex-col gap-3 border border-foreground p-4">
			<div className="flex flex-col gap-0.5">
				<p className="text-sm">
					<span className="caps">{person.name}</span> wants to share {n} outfit
					{n === 1 ? "" : "s"}
				</p>
				<span className="wordmark truncate text-lg leading-tight">{title}</span>
			</div>
			{n > 0 && (
				<div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
					{outfits.slice(0, 6).map((o) => (
						<Link
							key={o.id}
							to="/outfits/$id"
							params={{ id: o.id }}
							aria-label="Open the outfit"
							className="aspect-[2/3] w-16 shrink-0 overflow-hidden bg-tile"
						>
							<OutfitImage outfit={o} sizes={OUTFIT_SIZES.thumb} />
						</Link>
					))}
				</div>
			)}
			<p className="text-xs text-muted-foreground">
				Accepting makes a link to vote with them, yours, in Votes. Nothing is
				public until you send it.
			</p>
			<div className="flex gap-2">
				<Button disabled={busy} onClick={() => void answer(true)}>
					Accept
				</Button>
				<Button
					variant="outline"
					disabled={busy}
					onClick={() => void answer(false)}
				>
					Decline
				</Button>
			</div>
		</article>
	);
}
