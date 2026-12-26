import { Alert, AlertAction, AlertDescription } from "@lifewright/ui/alert";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { toast } from "@lifewright/ui/sonner";
import { TextareaBase } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import {
	CheckIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ClockIcon,
	CopyIcon,
	FileTextIcon,
	PencilIcon,
	PlayIcon,
	RotateCcwIcon,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
	Message,
	MessageAction,
	MessageActions,
	MessageContent,
} from "#/components/ai-elements/message";
import {
	Sources,
	SourcesContent,
	SourcesTrigger,
} from "#/components/ai-elements/sources";
import { editAndResend, useRetryAt, useRunning } from "#/lib/chat";
import {
	CITATION_RE,
	linkAt,
	siteOf,
	type SourceMeta,
	toSeconds,
	youtubeThumb,
} from "#/lib/protocol";
import { SourcesContext, usePlayer } from "#/lib/sources";
import { type AssistantMsg, type UserMsg, updateMessage } from "#/lib/store";
import { sourceTokens, watchAsText } from "#/lib/watch";
import { youtubeId } from "#/lib/youtube";

import { Activity } from "./activity";
import { formatDate, typeLabel } from "./format";
import { UiBlocks } from "./genui";
import { Markdown } from "./markdown";

// One polite region for "copied" confirmations: the button's new name alone is not announced.
function announce(text: string) {
	const el = document.getElementById("copy-status");
	if (!el) return;
	el.textContent = "";
	requestAnimationFrame(() => {
		el.textContent = text;
	});
}

export function CopyStatus() {
	// <output> is the status element: polite by default, said once each time its text is set
	return <output id="copy-status" className="sr-only" aria-live="polite" />;
}

// A sent question: Copy, and Edit (an inline box; sending drops the later turns and runs it again),
// shown on hover and focus, always on touch screens.
export const UserBubble = memo(function UserBubble({
	msg,
	threadId,
}: {
	msg: UserMsg;
	threadId: string;
}) {
	const busy = Boolean(useRunning(threadId));
	const [editing, setEditing] = useState(false);
	const [copied, setCopied] = useState(false);
	const editBtn = useRef<HTMLButtonElement>(null);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(msg.text);
			setCopied(true);
			announce("Question copied");
			setTimeout(() => setCopied(false), 1800);
		} catch {
			toast.error("Couldn’t copy. Select the text and copy it instead.");
		}
	};
	const cardMatch = /^My (answers|picks):\n/.exec(msg.text);
	const card = cardMatch
		? {
				kind: cardMatch[1] as "answers" | "picks",
				// questions answered, or exercises picked (a line can hold several)
				count:
					cardMatch[1] === "picks"
						? msg.text
								.split("\n")
								.filter((l) => l.startsWith("- "))
								.reduce(
									(n, l) =>
										n +
										(l
											.slice(l.indexOf(":") + 1)
											.split(",")
											.filter((x) => x.trim()).length || 1),
									0,
								)
						: msg.text.split("\n").filter((l) => l.startsWith("- ")).length,
			}
		: null;
	return (
		<Message
			from="user"
			className={cn(
				"group/user gap-1",
				editing ? "max-w-full sm:max-w-[80%]" : "max-w-[85%] sm:max-w-[80%]",
			)}
			data-user-msg
			data-msg-id={msg.id}
		>
			<h2 className="sr-only">You said</h2>
			{editing ? (
				<EditBox
					text={msg.text}
					busy={busy}
					onCancel={() => {
						setEditing(false);
						requestAnimationFrame(() => editBtn.current?.focus());
					}}
					onSend={(text) => {
						setEditing(false);
						if (text.trim() && text.trim() !== msg.text)
							void editAndResend(threadId, msg.id, text);
					}}
				/>
			) : (
				<>
					{card ? (
						// answers sent from a card: the card above already shows them, one line is enough here
						<MessageContent className="rounded-2xl rounded-br-md bg-message text-[14px] text-muted-foreground group-[.is-user]:rounded-2xl group-[.is-user]:rounded-br-md group-[.is-user]:bg-message">
							<span className="sr-only">{msg.text}</span>
							<span aria-hidden="true">
								{card.kind === "answers" ? "Sent my answers" : "Sent my picks"}{" "}
								({card.count})
							</span>
						</MessageContent>
					) : (
						<MessageContent className="whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-message text-[15px] leading-relaxed group-[.is-user]:rounded-2xl group-[.is-user]:rounded-br-md group-[.is-user]:bg-message">
							{msg.text}
						</MessageContent>
					)}
					<MessageActions className="-mr-1.5 justify-end opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover/user:opacity-100 pointer-coarse:opacity-100">
						<MessageAction
							tooltip={copied ? "Copied" : "Copy"}
							label={copied ? "Copied" : "Copy question"}
							onClick={copy}
							className="text-muted-foreground pointer-coarse:size-11"
						>
							{copied ? <CheckIcon /> : <CopyIcon />}
						</MessageAction>
						<MessageAction
							ref={editBtn}
							tooltip="Edit"
							label="Edit question"
							disabled={busy}
							onClick={() => setEditing(true)}
							className="text-muted-foreground pointer-coarse:size-11"
						>
							<PencilIcon />
						</MessageAction>
					</MessageActions>
				</>
			)}
		</Message>
	);
});

function EditBox({
	text,
	busy,
	onCancel,
	onSend,
}: {
	text: string;
	busy: boolean;
	onCancel: () => void;
	onSend: (text: string) => void;
}) {
	const [value, setValue] = useState(text);
	const ref = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
	}, []);
	// grows with the text, like the composer
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-measures when the text changes
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
	}, [value]);
	// unchanged text: nothing new to run (a re-run costs the reader 20 to 40 seconds)
	const canSend =
		Boolean(value.trim()) &&
		value.trim() !== text.trim() &&
		!busy &&
		value.length <= 4000;
	return (
		<form
			className="flex w-full flex-col gap-2 rounded-2xl bg-message p-3 ring-1 ring-border sm:min-w-[28rem]"
			onSubmit={(e) => {
				e.preventDefault();
				if (canSend) onSend(value);
			}}
		>
			<TextareaBase
				ref={ref}
				value={value}
				onChange={(e) => setValue(e.target.value)}
				aria-label="Edit your question"
				rows={1}
				className="w-full resize-none bg-transparent text-[16px] leading-relaxed outline-none sm:text-[15px] pointer-coarse:text-[16px]"
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						e.preventDefault();
						e.stopPropagation();
						onCancel();
					} else if (
						e.key === "Enter" &&
						!e.shiftKey &&
						!e.nativeEvent.isComposing
					) {
						e.preventDefault();
						if (canSend) onSend(value);
					}
				}}
			/>
			<div className="flex items-center justify-end gap-2">
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onClick={onCancel}
					className="pointer-coarse:h-11"
				>
					Cancel
				</Button>
				<Button
					type="submit"
					size="sm"
					disabled={!canSend}
					aria-label="Send edited question"
					className="pointer-coarse:h-11"
				>
					Send
				</Button>
			</div>
		</form>
	);
}

const isWhole = (t: string) => toSeconds(t) < 10;

// Sources in the order the answer first cites them (this order numbers the chips and the cards),
// each with its cited timestamps sorted by time. A video embedded in the answer is a source too.
function citedOrder(text: string) {
	const seen = new Map<string, string[]>();
	for (const { id, t } of sourceTokens(text)) {
		const list = seen.get(id) ?? [];
		if (t && !isWhole(t) && !list.includes(t)) list.push(t);
		seen.set(id, list);
	}
	for (const list of seen.values())
		list.sort((a, b) => toSeconds(a) - toSeconds(b));
	return seen;
}

export function AssistantMessage({
	msg,
	threadId,
	isLast,
	onRetry,
}: {
	msg: AssistantMsg;
	threadId: string;
	isLast: boolean;
	onRetry: () => void;
}) {
	// Earlier attempts kept by Regenerate: "< 1/2 >" switches between them, the newest shows by default.
	// The version picked is saved with the message, so it survives a thread switch and a reload.
	const versions = useMemo(() => [...(msg.previous ?? []), msg], [msg]);
	const pick =
		msg.activeVersion != null && msg.activeVersion < versions.length
			? msg.activeVersion
			: null;
	const setPick = useCallback(
		(i: number) =>
			updateMessage(threadId, msg.id, (m) => ({
				...m,
				activeVersion: i === (m.previous?.length ?? 0) ? undefined : i,
			})),
		[threadId, msg.id],
	);
	const shownIndex = pick ?? versions.length - 1;
	const shown = versions[shownIndex] ?? msg;

	return (
		<AnswerView
			msg={shown}
			threadId={threadId}
			isLast={isLast}
			onRetry={onRetry}
			versions={
				versions.length > 1
					? { index: shownIndex, total: versions.length, set: setPick }
					: undefined
			}
		/>
	);
}

type Versions = { index: number; total: number; set: (i: number) => void };

function AnswerView({
	msg,
	threadId,
	isLast,
	onRetry,
	versions,
}: {
	msg: AssistantMsg;
	threadId: string;
	isLast: boolean;
	onRetry: () => void;
	versions?: Versions;
}) {
	const open = usePlayer();
	const [highlight, setHighlight] = useState<string | null>(null);
	const streaming = msg.status === "streaming";
	const cited = useMemo(() => citedOrder(msg.text), [msg.text]);
	// the moments whose exact words the agent read (knowledge_quote) before citing them
	const checks = useMemo(
		() =>
			msg.steps.flatMap((s) =>
				s.kind === "tool" &&
				s.name === "knowledge_quote" &&
				s.status === "done" &&
				s.place &&
				s.sources?.[0]
					? [{ id: s.sources[0].id, at: toSeconds(s.place) }]
					: [],
			),
		[msg.steps],
	);
	const ctx = useMemo(() => {
		const order = new Map([...cited.keys()].map((id, i) => [id, i + 1]));
		return {
			lookup: (id: string) => msg.citations[id] ?? msg.sources[id],
			open,
			highlight,
			index: (id: string) => order.get(id),
			moments: (id: string) => cited.get(id) ?? [],
			verified: (id: string, t: string | null) => {
				if (!t) return false;
				const at = toSeconds(t);
				return checks.some((c) => c.id === id && Math.abs(c.at - at) <= 90);
			},
		};
	}, [msg.citations, msg.sources, open, highlight, cited, checks]);
	const cards = [...cited.entries()]
		.map(([id, ts]) => ({ source: ctx.lookup(id), ts }))
		.filter((c): c is { source: SourceMeta; ts: string[] } =>
			Boolean(c.source),
		);
	const [sourcesOpen, setSourcesOpen] = useState(isLast);

	return (
		<SourcesContext.Provider value={ctx}>
			<Message
				from="assistant"
				className="max-w-full"
				aria-busy={streaming || undefined}
				data-msg-id={msg.id}
			>
				<h2 className="sr-only">Answer</h2>
				<MessageContent className="w-full gap-4 overflow-visible">
					{msg.fake ? (
						<p className="w-fit rounded-full border border-border border-dashed px-2.5 py-0.5 text-muted-foreground text-xs">
							Test mode: a scripted answer, not the AI coach
						</p>
					) : null}
					<Activity msg={msg} />
					<UiBlocks
						msg={msg}
						threadId={threadId}
						isLast={isLast}
						place="display"
					/>
					{msg.text ? <Markdown text={msg.text} streaming={streaming} /> : null}
					<UiBlocks
						msg={msg}
						threadId={threadId}
						isLast={isLast}
						place="interactive"
					/>
					{msg.status === "stopped" && !msg.text ? (
						<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
							<p className="text-muted-foreground text-sm">
								You stopped this answer.
							</p>
							{isLast ? (
								<Button
									size="sm"
									variant="ghost"
									onClick={onRetry}
									className="-ml-2 text-muted-foreground"
								>
									<RotateCcwIcon data-icon="inline-start" />
									Retry
								</Button>
							) : null}
						</div>
					) : null}

					{msg.status === "error" && msg.retryAt ? (
						<RateLimitNotice msg={msg} isLast={isLast} onRetry={onRetry} />
					) : msg.status === "error" ? (
						<Alert variant="destructive">
							<AlertDescription>
								{msg.error ?? "Something went wrong."}
							</AlertDescription>
							{msg.retryable && isLast ? (
								<AlertAction className="top-1/2 -translate-y-1/2">
									<Button size="sm" variant="outline" onClick={onRetry}>
										<RotateCcwIcon data-icon="inline-start" />
										Retry
									</Button>
								</AlertAction>
							) : null}
						</Alert>
					) : null}
					{msg.status === "interrupted" ? (
						<Alert>
							<AlertDescription>
								{msg.error ??
									"The page was reloaded or closed before this answer finished."}
							</AlertDescription>
							{isLast ? (
								<AlertAction>
									<Button size="sm" variant="outline" onClick={onRetry}>
										<RotateCcwIcon data-icon="inline-start" />
										Retry
									</Button>
								</AlertAction>
							) : null}
						</Alert>
					) : null}

					{!streaming && cards.length ? (
						<Sources
							open={sourcesOpen}
							onOpenChange={setSourcesOpen}
							className="fade-in mb-0 text-muted-foreground"
						>
							<h3 className="m-0 font-normal text-xs">
								<SourcesTrigger
									count={cards.length}
									className="h-7 gap-2 rounded-md text-xs transition-colors hover:text-foreground pointer-coarse:h-11 [&>svg]:transition-transform data-open:[&>svg]:rotate-180"
								>
									{/* a preview of what is inside, so a folded row still reads as evidence */}
									<span className="flex -space-x-1.5" aria-hidden="true">
										{cards.slice(0, 3).map(({ source }) =>
											source.kind === "video" ? (
												<img
													key={source.id}
													src={youtubeThumb(source)}
													alt=""
													loading="lazy"
													className="size-5 rounded-full object-cover ring-2 ring-background"
												/>
											) : (
												<span
													key={source.id}
													className="grid size-5 place-items-center rounded-full bg-primary-soft text-primary-strong ring-2 ring-background"
												>
													<FileTextIcon className="size-3" />
												</span>
											),
										)}
									</span>
									<span className="font-medium">
										{cards.length} source{cards.length > 1 ? "s" : ""}
									</span>
									<ChevronDownSmall />
								</SourcesTrigger>
							</h3>
							<SourcesContent className="@container mt-2 w-full">
								{/* one rule for every count: each card one column wide, cards of a row share a height */}
								<ol
									aria-label="Sources"
									className="grid grid-cols-1 items-stretch gap-2 @[35rem]:grid-cols-2"
								>
									{cards.map(({ source, ts }, i) => (
										<SourceCard
											key={source.id}
											n={i + 1}
											source={source}
											ts={ts}
											onHover={(h) => setHighlight(h ? source.id : null)}
											onOpen={(t) => open({ source, t, moments: ts })}
										/>
									))}
								</ol>
							</SourcesContent>
						</Sources>
					) : null}
				</MessageContent>
				{!streaming && (msg.text || versions || msg.ui?.length) ? (
					<Actions
						msg={msg}
						isLast={isLast}
						onRetry={onRetry}
						versions={versions}
					/>
				) : null}
			</Message>
		</SourcesContext.Provider>
	);
}

const clock = (at: number) =>
	new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// A quota notice, not a crash: neutral text with a clock, and no Retry that is certain to fail. Once the
// limit lifts, Retry comes back.
function RateLimitNotice({
	msg,
	isLast,
	onRetry,
}: {
	msg: AssistantMsg;
	isLast: boolean;
	onRetry: () => void;
}) {
	const until = useRetryAt();
	const waiting = Boolean(until && msg.retryAt && msg.retryAt > Date.now());
	return (
		<Alert>
			<ClockIcon />
			<AlertDescription className="text-foreground">
				{waiting
					? `${msg.error ?? "Message limit reached."}`
					: "The message limit has lifted. You can send this question again."}
			</AlertDescription>
			{isLast ? (
				<AlertAction>
					{waiting && msg.retryAt ? (
						<Button
							size="sm"
							variant="outline"
							disabled
							className="tabular-nums"
						>
							Available at {clock(msg.retryAt)}
						</Button>
					) : (
						<Button size="sm" variant="outline" onClick={onRetry}>
							<RotateCcwIcon data-icon="inline-start" />
							Retry
						</Button>
					)}
				</AlertAction>
			) : null}
		</Alert>
	);
}

function ChevronDownSmall() {
	return (
		<svg
			viewBox="0 0 16 16"
			className="size-3.5"
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.75"
		>
			<path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

function SourceCard({
	n,
	source,
	ts,
	onHover,
	onOpen,
}: {
	n: number;
	source: SourceMeta;
	ts: string[];
	onHover: (h: boolean) => void;
	onOpen: (t?: string | null) => void;
}) {
	const video = source.kind === "video";
	const site = siteOf(source);
	// collapse only when it hides two or more moments: "+1 more" took the room of the pill it hid
	const shownMoments = ts.length > 5 ? 4 : 5;
	const hiddenMoments = Math.max(0, ts.length - shownMoments);
	const pill =
		"h-6 min-w-6 gap-1 rounded-full px-2 text-[11px] tabular-nums hover:bg-primary-soft hover:text-primary-strong pointer-coarse:h-11 pointer-coarse:px-3.5";
	return (
		<li
			className="group/card relative flex h-full gap-3 rounded-xl bg-card p-2 ring-1 ring-border transition-shadow hover:shadow-[var(--shadow-pop)]"
			onMouseEnter={() => onHover(true)}
			onMouseLeave={() => onHover(false)}
		>
			{/* the pill buttons below the title carry the card's actions: the thumbnail is a mouse shortcut, out
          of the tab order */}
			<ButtonBase
				type="button"
				onClick={() => onOpen(ts[0] ?? null)}
				className="relative aspect-video w-[72px] shrink-0 self-start min-[400px]:w-24 overflow-hidden rounded-lg bg-muted after:absolute after:inset-0 after:rounded-lg after:ring-1 after:ring-black/5 after:ring-inset"
				tabIndex={-1}
				aria-hidden="true"
			>
				{video ? (
					<>
						<img
							src={youtubeThumb(source)}
							alt=""
							loading="lazy"
							className="size-full object-cover transition-transform duration-300 group-hover/card:scale-[1.04]"
						/>
						<span className="absolute inset-0 grid place-items-center bg-black/0 transition-colors group-hover/card:bg-black/25">
							<span className="grid size-6 place-items-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover/card:opacity-100">
								<PlayIcon className="size-3 translate-x-px fill-current" />
							</span>
						</span>
					</>
				) : (
					<span className="flex size-full flex-col items-center justify-center gap-0.5 bg-primary-soft text-primary-strong">
						<FileTextIcon className="size-5" />
						<span className="font-semibold text-[9px] uppercase tracking-wider">
							{typeLabel(source)}
						</span>
					</span>
				)}
			</ButtonBase>
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<p className="flex gap-1.5 font-medium text-[13px] text-foreground leading-snug">
					{/* the same number style as the inline chip, so chip 1 and card 1 read as one source */}
					<span
						className="mt-px grid size-4 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-[10px] text-primary-strong tabular-nums"
						aria-hidden="true"
					>
						{n}
					</span>
					<span className="line-clamp-3 min-w-0 min-[400px]:line-clamp-2">
						<span className="sr-only">Source {n}: </span>
						{source.title}
					</span>
				</p>
				<p className="text-[11px] text-muted-foreground">
					{typeLabel(source)} · {formatDate(source.date)}
				</p>
				{video ? (
					<div className="flex flex-wrap gap-1 pt-0.5">
						{(ts.length ? ts : [null]).slice(0, shownMoments).map((t) => (
							<Button
								key={t ?? "whole"}
								size="xs"
								variant="secondary"
								onClick={() => onOpen(t)}
								className={pill}
								aria-label={
									t ? `Play ${source.title} at ${t}` : `Play ${source.title}`
								}
							>
								<PlayIcon className="size-2.5 fill-current" />
								{t ?? "Full video"}
							</Button>
						))}
						{/* more moments than fit (two or more): the player lists them all */}
						{hiddenMoments ? (
							<Button
								size="xs"
								variant="ghost"
								onClick={() => onOpen(ts[shownMoments])}
								className={cn(
									pill,
									"bg-transparent text-muted-foreground ring-1 ring-border ring-inset hover:text-foreground",
								)}
								aria-label={`${hiddenMoments} more moments: open ${source.title} in the player`}
							>
								+{hiddenMoments} more
							</Button>
						) : null}
					</div>
				) : (
					<div className="flex flex-wrap gap-1 pt-0.5">
						<Button
							size="xs"
							variant="secondary"
							onClick={() => onOpen(null)}
							className={pill}
							aria-label={`Read ${source.title}`}
						>
							<FileTextIcon className="size-2.5" />
							{site ? `Read on ${site}` : "Read their words"}
						</Button>
					</div>
				)}
			</div>
		</li>
	);
}

// The answer as Markdown: each citation is a link to the exact moment ("[1 · 03:03](youtu.be/…?t=183)"),
// an embedded video is a plain line ("Watch: <title> at 02:15 https://youtu.be/…?t=135"), and the sources
// list every moment cited under each source.
function plainText(msg: AssistantMsg) {
	const used = new Map<string, { n: number; moments: string[] }>();
	const video = (id: string, t: string | undefined) => {
		const s = msg.citations[id] ?? msg.sources[id];
		return s?.kind === "video"
			? { title: s.title, link: shareLink(s, t ?? null) }
			: undefined;
	};
	// numbered as on screen: in the order the answer points at them, embedded videos included
	for (const { id, t, watch } of sourceTokens(msg.text)) {
		const s = msg.citations[id] ?? msg.sources[id];
		if (!s || (watch && s.kind !== "video")) continue;
		if (!used.has(id)) used.set(id, { n: used.size + 1, moments: [] });
		const u = used.get(id) as { n: number; moments: string[] };
		if (watch && t && !isWhole(t) && !u.moments.includes(t)) u.moments.push(t);
	}
	const body = watchAsText(msg.text, video)
		.replace(/\[#(\d{1,3})\](?!\()/g, "(#$1)")
		.replace(/[ \t]*\[\[/g, " [[")
		.replace(CITATION_RE, (_m, id: string, t?: string) => {
			const s = msg.citations[id] ?? msg.sources[id];
			if (!s) return "";
			if (!used.has(id)) used.set(id, { n: used.size + 1, moments: [] });
			const u = used.get(id) as { n: number; moments: string[] };
			const at = s.kind === "video" && t && !isWhole(t) ? t : null;
			if (at && !u.moments.includes(at)) u.moments.push(at);
			const label = `${u.n}${at ? ` · ${at}` : ""}`;
			const link = shareLink(s, at);
			return link ? `[${label}](${link})` : `[${label}]`;
		})
		.replace(/ +([.,;:!?])/g, "$1");
	const notes = [...used.entries()].map(([id, u]) => {
		const s = (msg.citations[id] ?? msg.sources[id]) as SourceMeta;
		const moments = u.moments
			.sort((a, b) => toSeconds(a) - toSeconds(b))
			.map((t) => `   - ${t}: ${shareLink(s, t)}`);
		const link = shareLink(s, null);
		return [
			`${u.n}. ${s.title}${link ? `: ${link}` : ""}`,
			...(link ? moments : []),
		].join("\n");
	});
	return notes.length
		? `${body.trim()}\n\nSources\n${notes.join("\n")}`
		: body.trim();
}

/** The shortest address of a moment; empty for a text that has none. */
function shareLink(s: SourceMeta, t: string | null) {
	const id = youtubeId(s.url);
	return id
		? `https://youtu.be/${id}${t ? `?t=${toSeconds(t)}` : ""}`
		: linkAt(s, t);
}

function Actions({
	msg,
	isLast,
	onRetry,
	versions,
}: {
	msg: AssistantMsg;
	isLast: boolean;
	onRetry: () => void;
	versions?: Versions;
}) {
	const [copied, setCopied] = useState(false);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(plainText(msg));
			setCopied(true);
			announce("Answer copied");
			setTimeout(() => setCopied(false), 1800);
		} catch {
			toast.error("Couldn’t copy. Select the text and copy it instead.");
		}
	};
	return (
		<MessageActions
			className={cn(
				"-ml-1.5 transition-opacity duration-200 pointer-coarse:opacity-100",
				isLast || versions
					? "opacity-100"
					: "opacity-0 focus-within:opacity-100 group-hover:opacity-100",
			)}
		>
			{versions ? (
				<div className="mr-1 flex items-center text-muted-foreground text-xs tabular-nums">
					<MessageAction
						tooltip="Previous version"
						label="Previous version"
						disabled={versions.index === 0}
						onClick={() => versions.set(versions.index - 1)}
						className="pointer-coarse:size-11"
					>
						<ChevronLeftIcon />
					</MessageAction>
					<span aria-live="polite">
						<span className="sr-only">Version </span>
						{versions.index + 1}/{versions.total}
					</span>
					<MessageAction
						tooltip="Next version"
						label="Next version"
						disabled={versions.index === versions.total - 1}
						onClick={() => versions.set(versions.index + 1)}
						className="pointer-coarse:size-11"
					>
						<ChevronRightIcon />
					</MessageAction>
				</div>
			) : null}
			{msg.text ? (
				<MessageAction
					tooltip={copied ? "Copied" : "Copy"}
					label={copied ? "Copied" : "Copy answer"}
					onClick={copy}
					className="pointer-coarse:size-11"
				>
					{copied ? <CheckIcon /> : <CopyIcon />}
				</MessageAction>
			) : null}
			{isLast && msg.text ? (
				<MessageAction
					tooltip="Regenerate"
					label="Regenerate"
					onClick={onRetry}
					className="pointer-coarse:size-11"
				>
					<RotateCcwIcon />
				</MessageAction>
			) : null}
		</MessageActions>
	);
}
