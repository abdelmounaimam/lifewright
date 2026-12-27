import { useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { ComposerProvider } from "@lifewright/ui/composer";
import { ButtonLink, Link } from "@lifewright/ui/link";
import { NavTabs } from "@lifewright/ui/nav-tabs";
import { PageHeader } from "@lifewright/ui/page-header";
import { cn } from "@lifewright/ui/utils";

import { CloseIcon, StylistIcon } from "#/components/icons";
import { KeyHowTo } from "#/components/key-how-to";
import { MessageBox } from "#/components/stylist/message-box";
import type { StylistContext, StylistConversation } from "#/lib/contract";
import { useChoices, useOutfits, useProfile } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { useStartConversation, useStylist } from "#/lib/stylist";
import {
	removeConversation,
	restoreConversation,
} from "#/stylist/stylist.functions";

interface Suggestion {
	text: string;
	hint: string;
	context?: StylistContext;
}

/**
 * The four suggestions of the empty state: what the person dresses for when they said it, their style, and their last
 * outfit for "Rework".
 */
function useSuggestions(): Suggestion[] {
	const { style } = useProfile();
	const { occasions, side } = useChoices();
	const outfits = useOutfits();
	const last = outfits.find((o) => o.status === "done" || o.status === "flat");
	const [first, second] = occasions ?? [];

	const occasion: Suggestion = first
		? { text: `An outfit for: ${first}`, hint: "What you dress for" }
		: { text: "A wedding on Saturday", hint: "Smart, from your rack" };
	const gym: Suggestion = second
		? { text: `An outfit for: ${second}`, hint: "What you dress for" }
		: {
				text: "A full gym outfit",
				hint: style.styles.includes("gym")
					? "Your gym style, head to toe"
					: "Shoes to top, ready to train",
			};
	const rework: Suggestion = last
		? {
				text: "Rework my last outfit",
				hint: "The one you made last",
				context: { outfitId: last.id },
			}
		: { text: "A smart casual Friday", hint: "Office to dinner" };
	const gap: Suggestion = {
		text: "What is my rack missing?",
		hint:
			side === "both" || side === null
				? "The most useful addition"
				: `One piece, from the ${side}'s side`,
	};
	// One style picked in the profile: its suggestion first.
	return style.styles.length === 1 && style.styles[0] === "gym"
		? [gym, occasion, rework, gap]
		: [occasion, gym, rework, gap];
}

/** New · History, the two views of the Stylist tab, drawn like "All outfits · Collections". */
function StylistNavigation() {
	const count = useStylist().conversations.length;
	return (
		<NavTabs
			label="Stylist views"
			className="sm:w-80"
			items={[
				{ to: "/stylist", label: "New", exact: true },
				{
					to: "/stylist/history",
					label: count ? `History ${count}` : "History",
				},
			]}
		/>
	);
}

/**
 * The Stylist tab (/stylist): "What are we dressing for?" with four suggestions and a message box. The past
 * conversations are in their own view, /stylist/history. A suggestion or a message starts a conversation and opens it
 * on the stylist's answer. Without a key, the page says what the stylist does, how to turn it on, and where else to
 * ask the same.
 */
export function StylistHomePage() {
	const { start, busy } = useStartConversation();
	const { on, voices } = useStylist();
	const suggestions = useSuggestions();

	// A chat screen (the shell's fill column): the welcome in the middle of the free room, the suggestions and the
	// message box pinned at the bottom, on the tab bar, never under it, and on the keyboard while it is up.
	return (
		<>
			<div className="shrink-0 px-[var(--gutter)]">
				<PageHeader title="Stylist" />
			</div>
			<div className="stylist-chat mx-auto flex w-full max-w-[760px] min-w-0 flex-col px-[var(--gutter)]">
				<StylistNavigation />

				<section
					aria-labelledby="stylist-title"
					className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-6"
				>
					<div className="m-auto flex w-full flex-col items-center gap-3 text-center">
						<StylistIcon className="size-8" />
						<h2
							id="stylist-title"
							className="wordmark text-2xl leading-tight text-balance sm:text-3xl"
						>
							What are we dressing for?
						</h2>
						<p className="max-w-80 text-sm text-balance text-muted-foreground">
							Tell me the occasion. I pick from your rack, you try the look on
							with one tap.
							{voices.length > 0 &&
								` I quote ${voices.join(" and ")} when they spoke about it.`}
						</p>
						{!on && (
							<div className="mt-3 w-full max-w-md bg-tile px-4 py-4 text-left text-sm">
								<KeyHowTo need="stylist" />
							</div>
						)}
					</div>
				</section>

				{on && (
					<div className="flex shrink-0 flex-col gap-3 pb-3 kb:pb-2 sm:pb-6">
						{/* Suggestions as in a chat app: one row you swipe on a phone, two columns on a computer. */}
						<ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0">
							{suggestions.map((s) => (
								<li
									key={s.text}
									className="w-[13.5rem] shrink-0 snap-start sm:w-auto"
								>
									<ButtonBase
										disabled={busy}
										onClick={() => void start(s.text, s.context)}
										className="flex h-full w-full min-w-0 flex-col gap-0.5 px-3.5 py-3 text-left ring-1 ring-foreground/15 ring-inset transition hover:bg-tile hover:ring-foreground disabled:opacity-40"
									>
										<span className="w-full truncate text-sm font-medium">
											{s.text}
										</span>
										<span className="w-full truncate text-xs text-muted-foreground">
											{s.hint}
										</span>
									</ButtonBase>
								</li>
							))}
						</ul>
						<ComposerProvider>
							<MessageBox onSend={(text) => void start(text)} blocked={busy} />
						</ComposerProvider>
					</div>
				)}
			</div>
		</>
	);
}

/** /stylist/history: every conversation, newest first. */
export function StylistHistory() {
	const { conversations } = useStylist();
	const newest = [...conversations].sort((a, b) =>
		b.updatedAt.localeCompare(a.updatedAt),
	);
	return (
		<>
			<PageHeader title="Stylist" />
			<div className="mx-auto flex w-full max-w-[760px] min-w-0 flex-col gap-6">
				<StylistNavigation />
				{newest.length === 0 ? (
					<section className="flex flex-col items-start gap-4 py-6">
						<p className="text-sm text-muted-foreground">
							No conversation yet. Ask the stylist for a look and it lands here.
						</p>
						<ButtonLink to="/stylist">Start one</ButtonLink>
					</section>
				) : (
					<section aria-label="Conversations">
						<ul className="flex flex-col">
							{newest.map((c) => (
								<ConversationRow key={c.id} conversation={c} />
							))}
						</ul>
					</section>
				)}
			</div>
		</>
	);
}

/** One conversation: its title and last line, a dot while the stylist writes, deleted with Undo. */
function ConversationRow({
	conversation: c,
}: {
	conversation: StylistConversation;
}) {
	const { run, busy } = useWrite();
	const { ago } = useFormat();
	return (
		<li className="group flex min-w-0 items-stretch border-b border-foreground/10">
			<Link
				to="/stylist/$id"
				params={{ id: c.id }}
				className="flex min-w-0 flex-1 flex-col gap-0.5 py-3 pr-2 hover:bg-muted"
			>
				<span className="flex min-w-0 items-center gap-2">
					{c.running && (
						<span
							role="img"
							aria-label="The stylist is answering"
							className="size-2 shrink-0 animate-pulse bg-primary motion-reduce:animate-none"
						/>
					)}
					<span className="truncate text-sm font-medium">
						{c.title ?? "New conversation"}
					</span>
					<span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
						{ago(c.updatedAt)}
					</span>
				</span>
				{c.preview && (
					<span className="truncate text-xs text-muted-foreground">
						{c.preview}
					</span>
				)}
			</Link>
			<Button
				variant="ghost"
				size="icon-lg"
				disabled={busy}
				onClick={() =>
					void run(() => removeConversation({ data: { id: c.id } }), {
						success: "Conversation deleted",
						undo: () => restoreConversation({ data: { id: c.id } }),
						undone: "Conversation back",
					})
				}
				aria-label={`Delete ${c.title ?? "this conversation"}`}
				className={cn(
					"my-auto shrink-0 text-muted-foreground",
					"sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100",
				)}
			>
				<CloseIcon className="size-4" />
			</Button>
		</li>
	);
}
