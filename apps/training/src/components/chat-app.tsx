import { APP } from "@lifewright/app/identity";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import { ScrollArea } from "@lifewright/ui/scroll-area";
import { Skeleton } from "@lifewright/ui/skeleton";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowDownIcon, ClockIcon, MessageCircleIcon } from "lucide-react";
import { useReducedMotion } from "motion/react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";

import {
	Conversation,
	ConversationContent,
} from "#/components/ai-elements/conversation";
import {
	PromptInputProvider,
	usePromptInputController,
} from "#/components/ai-elements/prompt-input";
import { useIsMobile } from "#/hooks/use-mobile";
import {
	regenerate,
	resumeMissed,
	send,
	setAuthLostHandler,
	stop,
	useRetryAt,
	useRunning,
	useRuns,
} from "#/lib/chat";
import { useCoach } from "#/lib/coach";
import { stopInline, useInlinePlaying } from "#/lib/inline-player";
import {
	PlayerContext,
	type PlayerTarget,
	PlayingContext,
} from "#/lib/sources";
import {
	type AssistantMsg,
	createThread,
	getDraft,
	getThread,
	hydrate,
	setDraft,
	type Thread,
	useThreads,
	wasDeleted,
} from "#/lib/store";

import { useSuggestions } from "./coach-home";
import {
	COMPOSER,
	dropFocusProxy,
	focusComposer,
	openedFromHome,
	takeComposerFocus,
} from "./coach-nav";
import { Composer } from "./composer";
import { HowItWorks } from "./how-it-works";
import { AssistantMessage, CopyStatus, UserBubble } from "./message";
import { NewChatButton } from "./new-chat-button";
import { VideoPane, VideoSheet } from "./video-panel";

const disclaimer = ({ held, name }: ReturnType<typeof useCoach>) =>
	held
		? `Answers come only from what ${name} said in public or in a text you own. Unofficial, can make mistakes, not medical advice.`
		: "Answers come from your log and speak for no coach. They can make mistakes and are not medical advice.";
// Below this width a docked player would leave the conversation under ~560px: the player opens as a
// bottom sheet instead (phones, and tablets in portrait).
const SHEET_QUERY = "(max-width: 939px), (max-height: 499px)";
function useMedia(query: string) {
	return useSyncExternalStore(
		(l) => {
			const mq = window.matchMedia(query);
			mq.addEventListener("change", l);
			return () => mq.removeEventListener("change", l);
		},
		() => window.matchMedia(query).matches,
		() => false,
	);
}
const coarse = () => window.matchMedia("(pointer: coarse)").matches;

// The scrolling element around a node (the conversation).
function scrollParent(el: HTMLElement) {
	for (let p = el.parentElement; p; p = p.parentElement) {
		const o = getComputedStyle(p).overflowY;
		if (o === "auto" || o === "scroll") return p;
	}
	return null;
}
// Opening the docked player narrows the lane and reflows the answer: keep the clicked chip where the
// reader saw it, after the layout settles (twice: after the reflow and after the pane's entrance).
function keepInView(el: HTMLElement) {
	const scroller = scrollParent(el);
	if (!scroller) return;
	const before = el.getBoundingClientRect().top;
	const fix = () => {
		if (!el.isConnected) return;
		const d = el.getBoundingClientRect().top - before;
		if (Math.abs(d) > 1) scroller.scrollTop += d;
	};
	requestAnimationFrame(() => requestAnimationFrame(fix));
	setTimeout(fix, 320);
}

// focus was dropped (the focused button unmounted or became disabled): it belongs in the composer
const focusLost = () => {
	const a = document.activeElement;
	return (
		!a ||
		a === document.body ||
		(a instanceof HTMLButtonElement && a.disabled) ||
		!a.isConnected
	);
};

export function ChatApp({ threadId }: { threadId?: string }) {
	return (
		<PromptInputProvider>
			<Shell threadId={threadId} />
		</PromptInputProvider>
	);
}

function Shell({ threadId }: { threadId?: string }) {
	const { threads, hydrated } = useThreads();
	const coach = useCoach();
	const run = useRunning(threadId);
	const runs = useRuns();
	const navigate = useNavigate();
	const router = useRouter();
	const mobile = useIsMobile();
	const sheetMode = useMedia(SHEET_QUERY) || mobile;
	const retryAt = useRetryAt();
	const { textInput } = usePromptInputController();
	const [player, setPlayer] = useState<PlayerTarget | null>(null);
	const [howOpen, setHowOpen] = useState(false);
	// content under the header: it gets its edge
	const [scrolled, setScrolled] = useState(false);

	useEffect(hydrate, []);
	useEffect(() => setAuthLostHandler(() => router.invalidate()), [router]);
	// an answer this conversation missed (cut stream, reload) may be waiting on the server
	// biome-ignore lint/correctness/useExhaustiveDependencies: threadId is the trigger
	useEffect(() => resumeMissed(), [threadId]);

	const thread = threadId ? threads.find((t) => t.id === threadId) : undefined;
	const busy = Boolean(run);
	const empty = !thread?.messages.length;

	// A link to a conversation this browser does not have (shared from another device, or cleared):
	// say why, instead of silently landing on a new chat.
	useEffect(() => {
		if (!hydrated || !threadId || thread) return;
		if (!wasDeleted(threadId)) {
			toast("This conversation isn’t saved in this browser", {
				id: "unknown-thread",
				description:
					"Conversations stay on the device where they were started.",
			});
		}
		void navigate({ to: "/coach", replace: true });
	}, [hydrated, threadId, thread, navigate]);

	// Tab title follows the conversation, so tabs and history entries can be told apart.
	useEffect(() => {
		const t = thread?.title;
		document.title = t
			? `${t.length > 70 ? `${t.slice(0, 69).trimEnd()}…` : t} · ${APP.name}`
			: `New chat · ${APP.name}`;
	}, [thread?.title]);
	useEffect(
		() => () => {
			document.title = `Coach · ${APP.name}`;
		},
		[],
	);

	// Another conversation (a shortcut, a toast's Open): a sheet over the old one goes, a docked pane
	// can keep playing beside the new one.
	const shownFor = useRef(threadId);
	useEffect(() => {
		if (shownFor.current === threadId) return;
		shownFor.current = threadId;
		if (sheetMode) setPlayer(null);
	}, [threadId, sheetMode]);

	// Drafts are kept per conversation.
	const draftKey = threadId ?? "new";
	const keyRef = useRef(draftKey);
	const setInput = useRef(textInput.setInput);
	setInput.current = textInput.setInput;
	const draft = textInput.value;
	// nothing is saved before the stored draft has been put back: the first run, with an empty composer,
	// would otherwise delete it
	const restored = useRef(false);
	useEffect(() => {
		if (keyRef.current !== draftKey) {
			keyRef.current = draftKey;
			setInput.current(getDraft(draftKey));
			return;
		}
		if (restored.current) setDraft(draftKey, draft);
	}, [draftKey, draft]);
	useEffect(() => {
		if (!hydrated || restored.current) return;
		const saved = getDraft(keyRef.current);
		if (saved) setInput.current(saved);
		restored.current = true;
	}, [hydrated]);
	// The composer is focused whenever this screen shows or the conversation changes (the screen stays
	// mounted from one chat to the next). On phones only when a tap asked for it ("Ask a question…", New
	// chat): the request is taken here, on every change, so it never outlives its navigation.
	const asked = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: draftKey is the trigger
	useEffect(() => {
		if (!hydrated) return;
		// kept until the frame runs: a quick second change must not lose a request already taken
		if (takeComposerFocus()) asked.current = true;
		const raf = requestAnimationFrame(() => {
			const force = asked.current;
			asked.current = false;
			// no composer to take it (it did not render): the stand-in hands the focus to the title
			if (!focusComposer(force) && force) dropFocusProxy();
		});
		return () => cancelAnimationFrame(raf);
	}, [hydrated, draftKey]);

	// "Esc to stop" works in the composer only, where the hint is shown (see Composer): elsewhere Escape is
	// what people press to leave a tooltip, a hover card or a widget, and a stray press would throw away a
	// 20 to 40 second run.

	// Starting (Regenerate, Retry) or stopping a run removes the button that had focus: keep focus in the
	// composer rather than dropping it to the top of the document, as ChatGPT does.
	const wasBusy = useRef(busy);
	useEffect(() => {
		if (wasBusy.current === busy) return;
		wasBusy.current = busy;
		requestAnimationFrame(() => {
			if (focusLost()) focusComposer();
		});
	}, [busy]);

	// An answer finished (or failed) in another conversation: say so (sonner announces it politely).
	const prevRuns = useRef<Set<string>>(new Set());
	useEffect(() => {
		const now = new Set(runs.keys());
		for (const id of prevRuns.current) {
			if (now.has(id) || id === threadId) continue;
			const t = getThread(id);
			const last = t?.messages.at(-1);
			if (!t || last?.role !== "assistant") continue;
			const action = {
				label: "Open",
				onClick: () =>
					navigate({ to: "/coach/c/$threadId", params: { threadId: id } }),
			};
			const name =
				t.title.length > 48 ? `${t.title.slice(0, 47).trimEnd()}…` : t.title;
			if (last.status === "done")
				toast("Answer ready", { id: `ready-${id}`, description: name, action });
			else if (last.status === "error")
				toast.error(`Couldn’t answer “${name}”`, {
					id: `failed-${id}`,
					description: last.error,
					action,
				});
		}
		prevRuns.current = now;
	}, [runs, threadId, navigate]);

	const onSend = useCallback(
		(text: string) => {
			if (busy) return;
			let t = thread;
			if (!t) {
				t = createThread(text);
				setDraft("new", "");
				// in place: Back from the conversation leads where Back from the new chat did
				void navigate({
					to: "/coach/c/$threadId",
					params: { threadId: t.id },
					replace: true,
				});
			}
			setDraft(t.id, "");
			void send(t.id, text);
			// phones: drop the keyboard while the answer streams (as the ChatGPT app does)
			if (coarse())
				document.querySelector<HTMLTextAreaElement>(COMPOSER)?.blur();
		},
		[busy, thread, navigate],
	);

	const openPlayer = useCallback(
		(target: PlayerTarget) => {
			const { anchor, ...rest } = target;
			// one video at a time: a video in the pane stops the one playing inside an answer
			if (rest.source.kind === "video") stopInline();
			setPlayer(rest);
			if (!sheetMode && anchor) keepInView(anchor);
		},
		[sheetMode],
	);
	const closePlayer = useCallback(() => setPlayer(null), []);
	// Toasts float above the composer (--toast-bottom, styles.css): its height, which grows with the text
	useEffect(() => {
		const el = document.getElementById("composer");
		if (!el) return;
		const root = document.documentElement;
		const set = () =>
			root.style.setProperty("--composer-h", `${el.offsetHeight}px`);
		set();
		const ro = new ResizeObserver(set);
		ro.observe(el);
		return () => {
			ro.disconnect();
			root.style.removeProperty("--composer-h");
		};
	}, []);
	// The docked pane takes the right of the window: the floating tab bar (the frame's) centres on the
	// chat column instead of the window, so it never sits over the pane.
	const column = useRef<HTMLDivElement>(null);
	const docked = !sheetMode && Boolean(player);
	useEffect(() => {
		const el = column.current;
		if (!docked || !el) return;
		const root = document.documentElement;
		const set = () =>
			root.style.setProperty(
				"--pane-w",
				`${Math.max(0, window.innerWidth - el.getBoundingClientRect().right)}px`,
			);
		set();
		const ro = new ResizeObserver(set);
		ro.observe(el);
		return () => {
			ro.disconnect();
			root.style.removeProperty("--pane-w");
		};
	}, [docked]);
	// and a video started inside an answer closes the one in the pane (an article stays open)
	const inlinePlaying = useInlinePlaying();
	const paneVideo = player?.source.kind === "video";
	useEffect(() => {
		if (inlinePlaying && paneVideo) closePlayer();
	}, [inlinePlaying, paneVideo, closePlayer]);

	const lastPrompt = useMemo(
		() =>
			[...(thread?.messages ?? [])].reverse().find((m) => m.role === "user")
				?.text,
		[thread],
	);

	// Another conversation is still answering: say so, with a link, instead of a Stop button here.
	const elsewhere = useMemo(() => {
		for (const [id] of runs)
			if (id !== threadId) return threads.find((t) => t.id === id);
		return undefined;
	}, [runs, threadId, threads]);

	const onRetry = useCallback(() => {
		if (threadId) void regenerate(threadId);
	}, [threadId]);

	const playing = useMemo(
		() => (player ? { id: player.source.id, t: player.t ?? null } : null),
		[player],
	);

	const back = () => {
		// opened from the home: pop it, so the history does not grow a loop
		if (openedFromHome() && router.history.canGoBack()) router.history.back();
		else void navigate({ to: "/coach" });
	};

	return (
		<PlayerContext.Provider value={openPlayer}>
			<PlayingContext.Provider value={playing}>
				{/* the first stop for keyboard users: straight to the question field */}
				<ButtonBase
					type="button"
					onClick={() => focusComposer(true)}
					className="sr-only z-50 rounded-full bg-background font-medium text-foreground text-sm shadow-[var(--shadow-pop)] ring-1 ring-border focus:not-sr-only focus:fixed focus:top-[calc(env(safe-area-inset-top)+0.5rem)] focus:left-4 focus:inline-flex focus:h-11 focus:items-center focus:px-4"
				>
					Skip to question
				</ButtonBase>
				{/* the chat column and, on wide screens, the docked player beside it */}
				<div className="flex min-h-0 flex-1">
					<div
						ref={column}
						className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
					>
						{/* the header bleeds over the gutter of the shell, as on the other screens */}
						<div className="shrink-0 px-[var(--gutter)] *:mb-0">
							<PageHeader
								title={thread?.title ?? "New chat"}
								back
								onBack={back}
								backLabel="Back to Coach"
								scrolled={scrolled}
								settings={false}
								actions={<NewChatButton />}
							/>
						</div>

						{!hydrated ? (
							<Loading />
						) : !empty && thread ? (
							<ThreadView
								thread={thread}
								onRetry={onRetry}
								onScrolled={setScrolled}
							/>
						) : (
							<Welcome
								onScrolled={setScrolled}
								onPick={(s) => onSend(s)}
								onHow={() => setHowOpen(true)}
							/>
						)}

						<div
							id="composer"
							// in the flow under the scroll area, never over it: no background of its own
							className="shrink-0 px-4 pb-3 kb:pb-2 sm:px-5"
						>
							<div className="mx-auto w-full max-w-[var(--lane)]">
								{retryAt && !busy ? (
									<p className="mb-2 flex items-center justify-center gap-1.5 text-muted-foreground text-xs tabular-nums">
										<ClockIcon className="size-3.5" aria-hidden="true" />
										Message limit reached. You can send again at{" "}
										{new Date(retryAt).toLocaleTimeString([], {
											hour: "2-digit",
											minute: "2-digit",
										})}
										.
									</p>
								) : elsewhere && !busy ? (
									<output className="mb-2 flex items-center justify-center gap-1.5 text-muted-foreground text-xs">
										<span
											className="pulse-dot size-1.5 rounded-full bg-primary"
											aria-hidden="true"
										/>
										<span>
											<Link
												to="/coach/c/$threadId"
												params={{ threadId: elsewhere.id }}
												className="font-medium text-foreground underline-offset-2 hover:underline"
											>
												{elsewhere.title}
											</Link>{" "}
											is still answering.
										</span>
									</output>
								) : null}
								{coach.chat ? (
									<Composer
										busy={busy}
										blocked={Boolean(retryAt)}
										stopping={Boolean(run?.stopping)}
										onSend={onSend}
										onStop={() => threadId && stop(threadId)}
										lastPrompt={lastPrompt}
										compact={mobile}
										placeholder={
											mobile ? "Ask about training or nutrition" : undefined
										}
									/>
								) : (
									// the key was taken away: what was said stays readable
									<p className="text-balance pb-2 text-center text-muted-foreground text-sm">
										The chat is off in this copy. Ask in Claude instead.
									</p>
								)}
								{/* phones: the disclaimer shows in a new chat only, the conversation keeps the room */}
								<p
									className={cn(
										"mt-2 text-balance text-center text-[11px] text-muted-foreground kb:hidden [@media(max-height:499px)]:hidden",
										!(hydrated && empty) && "hidden sm:block",
									)}
								>
									{disclaimer(coach)}
								</p>
							</div>
						</div>
						<Announcer thread={thread} />
						<CopyStatus />
					</div>
					{!sheetMode && player ? (
						<VideoPane
							target={player}
							onChange={setPlayer}
							onClose={closePlayer}
							onFocusFallback={() => focusComposer()}
						/>
					) : null}
				</div>
				{sheetMode ? (
					<VideoSheet
						target={player}
						onChange={setPlayer}
						onClose={closePlayer}
					/>
				) : null}
				<HowItWorks open={howOpen} onOpenChange={setHowOpen} />
			</PlayingContext.Provider>
		</PlayerContext.Provider>
	);
}

// One polite announcement when an answer starts and when it is ready, instead of a live log that
// reads every timer tick and token to screen readers.
function Announcer({ thread }: { thread?: Thread }) {
	const last = thread?.messages.at(-1);
	const a = last?.role === "assistant" ? (last as AssistantMsg) : undefined;
	const [text, setText] = useState("");
	const prev = useRef<string | undefined>(undefined);
	useEffect(() => {
		const key = a ? `${a.id}:${a.status}` : undefined;
		if (key === prev.current) return;
		const was = prev.current;
		prev.current = key;
		if (!a || !was?.startsWith(a.id) || was.endsWith(a.status)) {
			// another conversation, or a fresh run: nothing stale stays in the region
			setText(a?.status === "streaming" ? "Working on it…" : "");
			return;
		}
		if (a.status === "done") {
			const n = Object.keys(a.citations).length;
			// a card waiting for the person is named, so a screen reader knows to go back up to it
			const wait = [...(a.ui ?? [])]
				.reverse()
				.find((u) =>
					["questions", "exercise_choice", "plan"].includes(u.block.kind),
				);
			const ask = wait
				? wait.block.kind === "questions"
					? " Questions to answer above."
					: wait.block.kind === "exercise_choice"
						? " Exercises to pick above."
						: " A plan to review above."
				: "";
			setText(
				`Answer ready${n ? `, ${n} source${n > 1 ? "s" : ""}` : ""}.${ask}`,
			);
		} else if (a.status === "stopped") setText("Stopped.");
		// an error is announced once, by its alert; repeating it here made screen readers read it twice
		else setText("");
	}, [a]);
	return (
		<output className="sr-only" aria-live="polite">
			{text}
		</output>
	);
}

function ThreadView({
	thread,
	onRetry,
	onScrolled,
}: {
	thread: Thread;
	onRetry: () => void;
	onScrolled: (scrolled: boolean) => void;
}) {
	const lastId = thread.messages.at(-1)?.id;
	const reduce = useReducedMotion();
	const anim = reduce ? "instant" : "smooth";
	return (
		<Conversation
			className="min-h-0 overflow-y-clip"
			aria-live="off"
			aria-label="Conversation"
			initial={anim}
			resize={anim}
		>
			{/* keyboard focus never lands under the header or under the fade and scroll button above the
          composer (WCAG 2.4.11): the browser scrolls a focused chip clear of both */}
			<ConversationContent
				scrollClassName="scroll-pt-8 scroll-pb-24 overscroll-contain"
				className="@container/lane mx-auto w-full max-w-[var(--lane)] gap-7 px-4 pt-6 pb-12 sm:px-5"
			>
				{thread.messages.map((m) =>
					m.role === "user" ? (
						<UserBubble key={m.id} msg={m} threadId={thread.id} />
					) : (
						<AssistantMessage
							key={m.id}
							msg={m}
							threadId={thread.id}
							isLast={m.id === lastId}
							onRetry={onRetry}
						/>
					),
				)}
				{/* room below the last turn, so a new question can scroll to the top (sized by ScrollManager) */}
				<div data-turn-spacer aria-hidden="true" className="-mt-7 shrink-0" />
			</ConversationContent>
			<ScrollManager thread={thread} />
			<ScrollEdge threadId={thread.id} onScrolled={onScrolled} />
		</Conversation>
	);
}

// Sending scrolls the new question to the top of the view, even when the reader was scrolled up (like
// ChatGPT and Claude), and the view follows the steps below it. Once the answer starts, the view holds
// with the question and the answer's first line together (or the answer's first line when the question
// is long), never at the end of a long answer. Scrolling up, or the scroll button, ends the hold.
function ScrollManager({ thread }: { thread: Thread }) {
	const ctx = useStickToBottomContext();
	const { scrollToBottom, scrollRef, contentRef } = ctx;
	const pin = useRef<string | null>(null);
	// set once the reader scrolls by hand after the pin: from then on the view is theirs
	const touched = useRef(false);

	const count = thread.messages.length;
	const prevCount = useRef(count);
	useEffect(() => {
		if (count > prevCount.current) {
			pin.current = null;
			touched.current = false;
			void scrollToBottom();
		}
		prevCount.current = count;
	}, [count, scrollToBottom]);

	const last = thread.messages.at(-1);
	const answering =
		last?.role === "assistant" &&
		last.status === "streaming" &&
		last.text.length > 0;
	const streaming = last?.role === "assistant" && last.status === "streaming";
	const lastId = last?.id;
	const live = useRef(streaming);
	live.current = streaming;
	useEffect(() => {
		if (answering && lastId && pin.current !== lastId) {
			pin.current = lastId;
			touched.current = false;
		}
	}, [answering, lastId]);

	// Where the view holds, in scroll coordinates: the question above the answer when both fit in about
	// half the screen, else the answer's first line (with the one-line "Worked for" header above it).
	const pinTop = useCallback((scroller: HTMLElement) => {
		const id = pin.current;
		const msg = id
			? scroller.querySelector<HTMLElement>(`[data-msg-id="${id}"]`)
			: null;
		const el = msg?.querySelector<HTMLElement>(".answer");
		if (!msg || !el) return null;
		const at = (n: Element) =>
			n.getBoundingClientRect().top -
			scroller.getBoundingClientRect().top +
			scroller.scrollTop;
		const answer = Math.max(0, at(el) - 52);
		const user = msg.previousElementSibling?.matches("[data-user-msg]")
			? Math.max(0, at(msg.previousElementSibling) - 16)
			: null;
		return user != null && answer - user < scroller.clientHeight * 0.45
			? user
			: answer;
	}, []);

	// The scroll target ("the bottom") becomes the pinned line while a pin holds.
	useLayoutEffect(() => {
		ctx.targetScrollTop = (target, { scrollElement }) => {
			const top = pinTop(scrollElement);
			return top == null ? target : Math.min(target, top);
		};
		return () => {
			ctx.targetScrollTop = null;
		};
	}, [ctx, pinTop]);

	// The room under the last turn: just enough for the last question to reach the top of the view.
	const spacerH = useRef(0);
	const sizeSpacer = useCallback(() => {
		const scroller = scrollRef.current;
		const spacer = scroller?.querySelector<HTMLElement>("[data-turn-spacer]");
		const users = scroller?.querySelectorAll<HTMLElement>("[data-user-msg]");
		const user = users?.[users.length - 1];
		if (!scroller || !spacer || !user) return;
		const userTop =
			user.getBoundingClientRect().top - spacer.getBoundingClientRect().top;
		// padding under the spacer (pb-12): 48px; the question sits 16px under the top edge
		const h = Math.max(
			0,
			Math.round(scroller.clientHeight + userTop - 16 - 48),
		);
		if (Math.abs(h - spacerH.current) > 1) {
			spacerH.current = h;
			spacer.style.height = `${h}px`;
		}
	}, [scrollRef]);

	// The library only ever scrolls down. When the steps above the answer collapse, the answer moves up
	// under a following view: bring the pinned line back (unless the reader has scrolled by hand).
	useEffect(() => {
		const scroller = scrollRef.current;
		const content = contentRef.current;
		if (!scroller || !content) return;
		const mark = () => {
			touched.current = true;
		};
		const onKey = (e: KeyboardEvent) => {
			if (
				[
					"ArrowUp",
					"ArrowDown",
					"PageUp",
					"PageDown",
					"Home",
					"End",
					" ",
				].includes(e.key)
			)
				mark();
		};
		scroller.addEventListener("wheel", mark, { passive: true });
		scroller.addEventListener("touchmove", mark, { passive: true });
		scroller.addEventListener("pointerdown", mark, { passive: true });
		scroller.addEventListener("keydown", onKey);
		sizeSpacer();
		// the spacer sits inside the observed content: resizing it in the callback would loop
		// ("ResizeObserver loop completed with undelivered notifications"), so the work waits a frame
		let raf = 0;
		const ro = new ResizeObserver(() => {
			if (raf) return;
			raf = requestAnimationFrame(() => {
				raf = 0;
				sizeSpacer();
				if (!pin.current || touched.current || ctx.state.escapedFromLock)
					return;
				const top = pinTop(scroller);
				if (top != null && scroller.scrollTop > top + 2)
					ctx.state.scrollTop = top;
			});
		});
		ro.observe(content);
		ro.observe(scroller);
		return () => {
			scroller.removeEventListener("wheel", mark);
			scroller.removeEventListener("touchmove", mark);
			scroller.removeEventListener("pointerdown", mark);
			scroller.removeEventListener("keydown", onKey);
			cancelAnimationFrame(raf);
			ro.disconnect();
		};
	}, [scrollRef, contentRef, ctx.state, pinTop, sizeSpacer]);

	// Our own "more below" button: hidden while the view holds at the pin during the run (the answer is
	// still being written under it), shown as soon as the answer is done and content continues below.
	// Blank room under the last turn does not count as "below".
	const [below, setBelow] = useState(false);
	// text sits under the bottom edge (the reader scrolled up, or the answer runs past it)
	const [under, setUnder] = useState(false);
	const update = useRef(() => {});
	useEffect(() => {
		const el = scrollRef.current;
		const content = contentRef.current;
		if (!el) return;
		let raf = 0;
		const measure = () => {
			raf = 0;
			const holding = Boolean(pin.current) && !touched.current && live.current;
			const rest =
				el.scrollHeight - spacerH.current - el.scrollTop - el.clientHeight;
			setBelow(!holding && rest > 96);
			setUnder(rest > 8);
		};
		update.current = () => {
			if (!raf) raf = requestAnimationFrame(measure);
		};
		measure();
		const onScroll = () => update.current();
		el.addEventListener("scroll", onScroll, { passive: true });
		const ro = new ResizeObserver(onScroll);
		ro.observe(el);
		if (content) ro.observe(content);
		return () => {
			el.removeEventListener("scroll", onScroll);
			cancelAnimationFrame(raf);
			ro.disconnect();
		};
	}, [scrollRef, contentRef]);
	// the run ended: the hold is over, so the button can say that more sits below
	useEffect(() => {
		if (!streaming) update.current();
	}, [streaming]);

	// The fade over the bottom edge, and the button seated in it so it never covers a readable line.
	// Shown only while text is scrolled under it: at rest the last turn ends clear of it.
	return (
		<>
			<div
				aria-hidden="true"
				className={cn(
					// tall enough that the line under the scroll button is faded out, not covered
					"pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-background from-25% via-background/85 to-transparent transition-opacity duration-200",
					under ? "opacity-100" : "opacity-0",
				)}
			/>
			{below ? (
				<Button
					type="button"
					variant="outline"
					size="icon"
					aria-label="Scroll to the latest message"
					onClick={() => {
						pin.current = null;
						touched.current = false;
						void scrollToBottom();
					}}
					className="fade-in absolute bottom-1 left-1/2 z-10 size-9 -translate-x-1/2 border-0 bg-background shadow-sm ring-1 ring-border pointer-coarse:size-11 dark:bg-card dark:hover:bg-muted"
				>
					<ArrowDownIcon className="size-4" />
				</Button>
			) : null}
		</>
	);
}

// Tells the header whether the conversation has scrolled under it.
function ScrollEdge({
	threadId,
	onScrolled,
}: {
	threadId: string;
	onScrolled: (scrolled: boolean) => void;
}) {
	const { scrollRef } = useStickToBottomContext();
	// biome-ignore lint/correctness/useExhaustiveDependencies: another thread starts its own measure
	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const set = () => onScrolled(el.scrollTop > 4);
		set();
		el.addEventListener("scroll", set, { passive: true });
		return () => el.removeEventListener("scroll", set);
	}, [scrollRef, onScrolled, threadId]);
	return null;
}

// A new chat: one line on what the coach knows, in the middle of the free room (no empty half screen),
// and two starters the home does not show, just above the composer (within the thumb's reach).
// It reads its own height (a size container): when room runs short (the keyboard is up) the icon goes
// first, then the line, and the starters settle on the composer. Below that, they scroll.
function Welcome({
	onPick,
	onHow,
	onScrolled,
}: {
	onPick: (s: string) => void;
	onHow: () => void;
	onScrolled: (scrolled: boolean) => void;
}) {
	const { held, name } = useCoach();
	const starters = useSuggestions().slice(4, 6);
	useEffect(() => onScrolled(false), [onScrolled]);
	return (
		<ScrollArea
			className="min-h-0 flex-1 [container-type:size]"
			viewportClassName="flex flex-col overscroll-contain"
			viewportProps={{
				onScroll: (e) => onScrolled(e.currentTarget.scrollTop > 4),
			}}
		>
			<div className="fade-in mx-auto flex w-full max-w-[var(--lane)] flex-1 flex-col gap-6 px-4 pt-4 pb-4 sm:px-5">
				<div className="my-auto flex flex-col items-center gap-3 px-4 text-center [@container(max-height:16rem)]:hidden">
					<span
						className="grid size-12 place-items-center rounded-full bg-primary-soft text-primary-strong [@container(max-height:19rem)]:hidden"
						aria-hidden="true"
					>
						<MessageCircleIcon className="size-6" />
					</span>
					<p className="max-w-xs text-balance text-[15px] text-muted-foreground leading-relaxed">
						{held
							? `The coach knows your logbook and your plan, and answers from what ${name} said. `
							: "The coach knows your logbook and your plan. "}
						<ButtonBase
							type="button"
							onClick={onHow}
							className="-my-3 inline-flex h-11 items-center font-medium text-link underline-offset-4 hover:underline"
						>
							How it works
						</ButtonBase>
					</p>
				</div>
				<ul
					aria-label="Starter questions"
					className="flex flex-col items-start gap-2 [@container(max-height:16rem)]:mt-auto"
				>
					{starters.map((s) => (
						<li key={s.text} className="max-w-full">
							<ButtonBase
								type="button"
								onClick={() => onPick(s.text)}
								className="flex min-h-11 items-center gap-2.5 rounded-full bg-card px-4 py-2 text-left text-sm leading-snug outline-none ring-1 ring-border transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring active:bg-muted"
							>
								<s.icon
									className="size-4 shrink-0 text-primary-strong"
									aria-hidden="true"
								/>
								<span className="min-w-0">{s.text}</span>
							</ButtonBase>
						</li>
					))}
				</ul>
			</div>
		</ScrollArea>
	);
}

function Loading() {
	return (
		<div
			className="mx-auto flex w-full max-w-[var(--lane)] flex-1 flex-col gap-4 px-5 pt-8"
			aria-busy="true"
		>
			<Skeleton className="ml-auto h-10 w-2/3 rounded-2xl" />
			<Skeleton className="h-4 w-1/3" />
			<Skeleton className="h-4 w-full" />
			<Skeleton className="h-4 w-5/6" />
		</div>
	);
}
