import { Button } from "@lifewright/ui/button";
import { ComposerProvider } from "@lifewright/ui/composer";
import { Link } from "@lifewright/ui/link";
import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
} from "@lifewright/ui/message-scroller";
import { PageHeader } from "@lifewright/ui/page-header";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { AddPiece, type Adding } from "#/components/add-piece";
import { MessageBox } from "#/components/stylist/message-box";
import {
	AssistantMessage,
	PendingAssistant,
	UserMessage,
} from "#/components/stylist/thread-message";
import type { StylistLook, StylistThread } from "#/lib/contract";
import { useConversation } from "#/lib/conversation";
import { fullName } from "#/lib/format";
import { useStylist } from "#/lib/stylist";
import { lastMine, openAsk } from "#/lib/stylist-events";
import { newestSeriesId } from "#/lib/stylist-series";

const route = getRouteApi("/_app/stylist/$id");

/**
 * A conversation (/stylist/$id): the thread in its own scroll box (it follows the end while the stylist writes, a
 * button brings it back when the person scrolled up), the message box under it. The page takes the shell's fill column
 * instead of scrolling a page, so the box stays on the tab bar, and on the keyboard while it is up.
 */
export function StylistThreadPage() {
	const { thread } = route.useLoaderData();
	const navigate = useNavigate();
	return (
		<>
			<div className="shrink-0 px-[var(--gutter)] *:mb-0">
				<PageHeader
					title={
						thread
							? (thread.conversation.title ?? "New conversation")
							: "Stylist"
					}
					back="always"
					onBack={() => void navigate({ to: "/stylist/history" })}
					backLabel="All conversations"
				/>
			</div>
			<div className="stylist-chat mx-auto flex w-full max-w-[760px] min-w-0 flex-col px-[var(--gutter)]">
				{thread ? (
					<ThreadView key={thread.conversation.id} saved={thread} />
				) : (
					<p className="py-6 text-sm">
						This conversation does not exist any more.{" "}
						<Link to="/stylist" className="underline">
							Back to the stylist
						</Link>
					</p>
				)}
			</div>
		</>
	);
}

function ThreadView({ saved }: { saved: StylistThread }) {
	const talk = useConversation(saved);
	const { thread, sending } = talk;
	const { on } = useStylist();
	const navigate = useNavigate();
	const [adding, setAdding] = useState<Adding | null>(null);

	const run = thread.run;
	const running = Boolean(run) || sending;
	const full = thread.conversation.full;
	const locked = running || full || !on;
	const ask = openAsk(thread);
	const looks = new Map(thread.looks.map((l) => [l.id, l]));
	const series = new Map(thread.series.map((s) => [s.id, s]));
	const newestSeries = newestSeriesId(thread);
	const last = thread.messages.at(-1);
	// Only the person's last message is a scroll anchor: a new one comes to the top of the thread with a peek of the
	// one before, and the scroller never jumps back to an older one when the list changes.
	const anchor = lastMine(thread)?.id;
	// Until the run's first event, the answer has no message yet.
	const waiting = running && last?.role === "user";

	// A tried look is an outfit the stylist can read; one not tried yet is named by its pieces.
	const variations = (look: StylistLook) =>
		look.status === "tried" && look.outfitId
			? talk.send("Show me variations of this look", undefined, {
					outfitId: look.outfitId,
				})
			: talk.send(
					`Show me variations of this look: ${look.items.map(fullName).join(", ")}`,
				);

	return (
		<>
			<MessageScrollerProvider autoScroll>
				<MessageScroller className="min-h-0 flex-1">
					<MessageScrollerViewport aria-label="Conversation with the stylist">
						<MessageScrollerContent className="gap-8 pt-2 pb-6">
							{thread.messages.map((m) => (
								<MessageScrollerItem
									key={talk.keyOf(m.id)}
									messageId={m.id}
									scrollAnchor={m.id === anchor}
								>
									{m.role === "user" ? (
										<UserMessage message={m} />
									) : (
										<AssistantMessage
											message={m}
											looks={looks}
											series={series}
											newestSeriesId={newestSeries}
											writing={run?.messageId === m.id}
											openAskIndex={ask?.messageId === m.id ? ask.index : null}
											locked={locked}
											onAnswer={(answers) =>
												talk.send(answers.join(", "), answers)
											}
											onUseItem={(item) =>
												talk.send(`Keep the ${fullName(item)}`)
											}
											onAddLink={setAdding}
											onVariations={variations}
											onVote={talk.vote}
										/>
									)}
								</MessageScrollerItem>
							))}
							{waiting && (
								<MessageScrollerItem messageId="pending">
									<PendingAssistant />
								</MessageScrollerItem>
							)}
						</MessageScrollerContent>
					</MessageScrollerViewport>
					<MessageScrollerButton />
				</MessageScroller>
			</MessageScrollerProvider>

			<div className="shrink-0 pt-2 pb-3 kb:pb-2 sm:pb-6">
				{!on ? (
					<p className="bg-tile px-4 py-3 text-sm">
						The stylist has no key any more, so it cannot answer. Your
						conversations stay here.{" "}
						<Link to="/stylist" className="underline underline-offset-4">
							How to turn it on
						</Link>
					</p>
				) : full ? (
					<div className="flex flex-col gap-2 bg-tile px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
						<p className="text-sm">This conversation is full.</p>
						<Button size="lg" onClick={() => void navigate({ to: "/stylist" })}>
							Start a new conversation
						</Button>
					</div>
				) : (
					<ComposerProvider>
						<MessageBox
							onSend={(text) => talk.send(text)}
							onStop={talk.stop}
							running={running}
							stopping={talk.stopping}
							placeholder={
								ask ? "Or say it in your own words" : "Reply to the stylist"
							}
						/>
					</ComposerProvider>
				)}
			</div>
			<AddPiece
				adding={adding}
				onChange={setAdding}
				onKept={(piece) => {
					setAdding(null);
					void navigate({ to: "/piece/$id", params: { id: piece.id } });
				}}
			/>
		</>
	);
}
