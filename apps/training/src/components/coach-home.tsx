// The Coach tab's root: a large title, what waits for the person, the conversations, and questions to
// start from. A conversation is a screen pushed over it (see chat-app.tsx).

import { ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { ButtonLink, Link } from "@lifewright/ui/link";
import { headerButton, PageHeader } from "@lifewright/ui/page-header";
import { Skeleton } from "@lifewright/ui/skeleton";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import {
	BeefIcon,
	CalendarDaysIcon,
	FlameIcon,
	LineChartIcon,
	type LucideIcon,
	SearchIcon,
	SparklesIcon,
	SquarePenIcon,
	TargetIcon,
	XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CARD, Group, LIST } from "#/components/gym/group";
import { send } from "#/lib/chat";
import { useCoach } from "#/lib/coach";
import { createThread, getDraft, hydrate, useThreads } from "#/lib/store";

import { ThreadList } from "./chat-history";
import {
	focusDropped,
	focusScreenTitle,
	requestComposerFocus,
	takeReturnThread,
} from "./coach-nav";
import { NewChatButton } from "./new-chat-button";

type Suggestion = { icon: LucideIcon; text: string };

/** Questions to start from: about their own log, then what only the coach they follow can answer. */
export function useSuggestions(): Suggestion[] {
	const { held, name } = useCoach();
	return [
		{ icon: CalendarDaysIcon, text: "What did I do in my last session?" },
		{ icon: LineChartIcon, text: "Show my progress on my main lifts" },
		{
			icon: FlameIcon,
			text: held
				? `My bench is stuck. What would ${name} do?`
				: "Which of my lifts are stuck, and since when?",
		},
		{ icon: TargetIcon, text: "Am I doing enough sets for my shoulders?" },
		{
			icon: SparklesIcon,
			text: held
				? `Let’s build a new training plan for me, based on what ${name} said.`
				: "Let’s build a new training plan for me.",
		},
		held
			? { icon: BeefIcon, text: "How much protein do I need when cutting?" }
			: { icon: BeefIcon, text: "How is my body weight moving?" },
	];
}

/** Starter questions in one grouped card: a tap asks it. */
export function SuggestionGroup({
	onPick,
	count = 4,
}: {
	onPick: (text: string) => void;
	count?: number;
}) {
	const suggestions = useSuggestions();
	return (
		<Group label="Ask the coach">
			<ul className={LIST}>
				{suggestions.slice(0, count).map((s) => (
					<li key={s.text}>
						<ButtonBase
							type="button"
							onClick={() => onPick(s.text)}
							className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left text-[15px] leading-snug outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted"
						>
							<s.icon
								className="size-5 shrink-0 text-primary-strong"
								aria-hidden="true"
							/>
							<span className="min-w-0 flex-1">{s.text}</span>
						</ButtonBase>
					</li>
				))}
			</ul>
		</Group>
	);
}

export function CoachHome() {
	const { hydrated } = useThreads();
	const { chat, held, name } = useCoach();
	const navigate = useNavigate();
	const [query, setQuery] = useState<string | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const searchButton = useRef<HTMLButtonElement>(null);
	useEffect(hydrate, []);

	// Back from a conversation: its row takes the focus, or the title when the row is gone (deleted). Not
	// when the focus is still somewhere (the Coach tab, tapped again)
	useEffect(() => {
		if (!hydrated) return;
		const raf = requestAnimationFrame(() => {
			const id = takeReturnThread();
			if (!focusDropped() && !document.activeElement?.matches("h1")) return;
			const row = id
				? document.querySelector<HTMLElement>(
						`[data-thread-id="${CSS.escape(id)}"]`,
					)
				: null;
			if (row) row.focus();
			else focusScreenTitle();
		});
		return () => cancelAnimationFrame(raf);
	}, [hydrated]);

	// a starter question opens its conversation, then asks: a page load during the navigation (a new
	// version of the app) would otherwise cut the request it had already started
	const ask = (text: string) => {
		const t = createThread(text);
		void navigate({
			to: "/coach/c/$threadId",
			params: { threadId: t.id },
		}).then(() => void send(t.id, text));
	};

	const searching = query !== null;
	const closeSearch = () => {
		setQuery(null);
		requestAnimationFrame(() => searchButton.current?.focus());
	};

	return (
		<>
			<PageHeader
				title="Coach"
				description={
					held
						? `Answers from what ${name} said`
						: "Answers from your plan and your log"
				}
				actions={
					<>
						<Toggle
							ref={searchButton}
							aria-label="Search chats"
							pressed={searching}
							title="Search chats"
							onPressedChange={() => {
								if (searching) return closeSearch();
								setQuery("");
								requestAnimationFrame(() => searchRef.current?.focus());
							}}
							className={cn(
								headerButton,
								searching && "bg-muted text-primary-strong",
							)}
						>
							<SearchIcon aria-hidden="true" />
						</Toggle>
						{chat ? <NewChatButton /> : null}
					</>
				}
			/>
			{!hydrated ? (
				<HomeLoading />
			) : searching ? (
				<div className="flex flex-col gap-6">
					<div className="relative">
						<SearchIcon
							className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
							aria-hidden="true"
						/>
						<InputBase
							ref={searchRef}
							type="search"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							onKeyDown={(e) => {
								if (e.key !== "Escape") return;
								e.preventDefault();
								if (query) setQuery("");
								else closeSearch();
							}}
							enterKeyHint="search"
							placeholder="Search your chats"
							aria-label="Search your chats"
							className="h-12 w-full rounded-full bg-card pr-12 pl-10 text-[16px] outline-none ring-1 ring-border placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
						/>
						<ButtonBase
							type="button"
							onClick={closeSearch}
							aria-label="Close search"
							className="absolute top-0.5 right-0.5 grid size-11 place-items-center rounded-full text-muted-foreground hover:text-foreground"
						>
							<XIcon className="size-5" aria-hidden="true" />
						</ButtonBase>
					</div>
					<ThreadList
						query={query}
						focusFallback={() => searchRef.current?.focus()}
						empty={
							<p className="px-4 py-6 text-center text-muted-foreground text-sm">
								{query.trim()
									? "No chat matches."
									: "Type to search titles and answers."}
							</p>
						}
					/>
				</div>
			) : (
				<div className="flex flex-col gap-6">
					{chat ? <AskRow /> : <AskElsewhere />}
					<ThreadList
						focusFallback={() => searchButton.current?.focus()}
						empty={
							chat ? (
								<p className="text-pretty px-4 text-muted-foreground text-sm leading-relaxed">
									No chats yet. Ask about your sessions, your lifts or your
									plan:{" "}
									{held
										? `answers come from what ${name} said and read your logbook`
										: "answers read your logbook"}
									. The list of your chats is on this device only. What you ask,
									and what is read in your log to answer, goes to Anthropic.
								</p>
							) : null
						}
					/>
					{chat ? <SuggestionGroup onPick={ask} /> : null}
					{held ? null : <NobodyHeld />}
				</div>
			)}
		</>
	);
}

/** No key on the server: the same questions are asked to their assistant, on the same log and the same plan. */
function AskElsewhere() {
	const { held, name } = useCoach();
	return (
		<Group label="Ask your assistant">
			<div className={cn(CARD, "flex flex-col gap-3 p-4")}>
				<p className="text-pretty text-sm leading-relaxed">
					Connect it to this app and ask there: it reads your log, writes your
					plan and logs your sets
					{held ? `, and answers from what ${name} said` : ""}.
				</p>
				<ButtonLink
					to="/settings"
					hash="app"
					variant="outline"
					className="h-11 self-start"
				>
					Connect your assistant
				</ButtonLink>
				<p className="text-pretty text-muted-foreground text-xs leading-relaxed">
					You can also chat here, with an Anthropic API key paid by use. It is
					optional: your assistant answers the same. To add it, ask your
					assistant, in the folder of your copy.
				</p>
			</div>
		</Group>
	);
}

/** Nobody's words are in the app: said once, with the way to change it. */
function NobodyHeld() {
	return (
		<p className="text-pretty px-4 text-muted-foreground text-sm leading-relaxed">
			The app holds no coach yet, so no advice here is said to come from one. To
			add yours, ask your assistant, in the folder of your copy: “Learn from
			this coach and give it to my training app”.
		</p>
	);
}

/** The way into a new chat, shaped like the field it opens (with the unsent draft, if any). */
function AskRow() {
	const [draft] = useState(() => getDraft("new").trim());
	return (
		<Link
			to="/coach/new"
			onClick={requestComposerFocus}
			className="flex h-12 items-center gap-3 rounded-full bg-card px-4 text-[15px] ring-1 ring-border transition-colors hover:bg-muted/60 active:bg-muted"
		>
			<SquarePenIcon
				className="size-5 shrink-0 text-primary-strong"
				aria-hidden="true"
			/>
			{draft ? (
				<span className="min-w-0 flex-1 truncate">
					<span className="sr-only">Continue your question: </span>
					{draft}
				</span>
			) : (
				<span className="min-w-0 flex-1 truncate text-muted-foreground">
					Ask a question…
				</span>
			)}
		</Link>
	);
}

function HomeLoading() {
	return (
		<div className="flex flex-col gap-6" aria-busy="true">
			<Skeleton className="h-12 rounded-full" />
			<Skeleton className="h-48 rounded-3xl" />
		</div>
	);
}
