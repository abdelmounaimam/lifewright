// The Coach's conversations, as the thread list of the Coach home: answering and waiting conversations
// first, then the rest, newest first, each with its age on the right. Rename and delete (with Undo) sit
// in each row's menu.

import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { InputBase } from "@lifewright/ui/input";
import { Link } from "@lifewright/ui/link";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import {
	ChevronRightIcon,
	CircleAlertIcon,
	EllipsisIcon,
	LoaderCircleIcon,
	PencilIcon,
	Trash2Icon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { short } from "#/components/gym/dates";
import { Group, LIST } from "#/components/gym/group";
import { dayAt } from "#/gym/measure";
import { getBook } from "#/gym/store";
import { stop, useRuns } from "#/lib/chat";
import { visitKey } from "#/lib/device-owner";
import {
	deleteThread,
	renameThread,
	restoreThread,
	type Thread,
	useThreads,
} from "#/lib/store";

/** Set by the waiting card: the conversation it opens lands on that card (genui/index.tsx). */
export const REVEAL_PENDING = visitKey("reveal-pending");

export type Waiting = "questions" | "exercise_choice" | "plan";
export const WAITING_LABEL: Record<Waiting, string> = {
	questions: "Questions to answer",
	exercise_choice: "Exercises to pick",
	plan: "A plan to review",
};

/**
 * What a recent conversation still waits for: the last answer's unanswered card, or the last plan of
 * the thread that was never used (another question after it does not make it go away).
 */
export function waitingFor(th: Thread): Waiting | null {
	if (Date.now() - th.updatedAt > 3 * 86400000) return null;
	const last = th.messages.at(-1);
	if (last?.role === "assistant" && last.status === "done") {
		const u = [...(last.ui ?? [])]
			.reverse()
			.find((x) => ["questions", "exercise_choice"].includes(x.block.kind));
		if (u && !u.answer) return u.block.kind as Waiting;
	}
	const plans = th.messages.flatMap((m) =>
		m.role === "assistant"
			? (m.ui ?? [])
					.filter((x) => x.block.kind === "plan")
					.map((x) => ({ x, at: m.startedAt }))
			: [],
	);
	// the newest version, not used yet (an earlier version in use does not make it reviewed)
	const newest = plans.at(-1);
	const settings = getBook().settings;
	if (
		!newest ||
		newest.x.answer?.kind === "applied" ||
		settings.planId === (newest.x.block as { plan?: { id?: string } }).plan?.id
	)
		return null;
	// proposed before the person last chose a plan (here or elsewhere): no longer waiting
	if ((settings.planUpdatedAt ?? 0) > newest.at) return null;
	return "plan";
}

const failed = (t: Thread) => {
	const last = t.messages.at(-1);
	return last?.role === "assistant" && last.status === "error";
};

// "now", "12m", "15h", "3d", "2w", then a date
function ago(at: number, now: number) {
	const m = Math.floor((now - at) / 60000);
	if (m < 1) return "now";
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d`;
	if (d < 35) return `${Math.floor(d / 7)}w`;
	return short(dayAt(at));
}

function useMinute() {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), 60000);
		return () => clearInterval(t);
	}, []);
	return now;
}

/**
 * The conversations: the newest one waiting for the person first, as a card, then the rest grouped.
 * `query` filters them in place (title and messages). `empty` shows when nothing does.
 */
export function ThreadList({
	query,
	focusFallback,
	empty,
}: {
	query?: string;
	/** where focus goes when the last row is deleted */
	focusFallback: () => void;
	empty: React.ReactNode;
}) {
	const { threads } = useThreads();
	const runs = useRuns();
	const now = useMinute();
	const [editing, setEditing] = useState<string | null>(null);

	const { featured, sections } = useMemo(() => {
		const sorted = [...threads].sort((a, b) => b.updatedAt - a.updatedAt);
		const q = query?.trim().toLowerCase();
		if (q) {
			const hits = sorted.filter(
				(t) =>
					t.title.toLowerCase().includes(q) ||
					t.messages.some((m) => m.text.toLowerCase().includes(q)),
			);
			return {
				featured: undefined,
				sections: hits.length ? [{ label: "Results", items: hits }] : [],
			};
		}
		const answering: Thread[] = [];
		const waiting: Thread[] = [];
		const rest: Thread[] = [];
		for (const t of sorted) {
			if (runs.has(t.id)) answering.push(t);
			else if (waitingFor(t)) waiting.push(t);
			else rest.push(t);
		}
		const featured = waiting.shift();
		return {
			featured,
			sections: [
				{ label: "Answering", items: answering },
				{ label: "Waiting for you", items: waiting },
				{
					label: answering.length || featured ? "Earlier" : "Recent",
					items: rest,
				},
			].filter((s) => s.items.length),
		};
	}, [threads, runs, query]);

	// Back to the conversation's row after renaming (Enter, Escape or blur), never to <body>.
	const finishEditing = (id: string, restore: boolean) => {
		setEditing(null);
		// two frames: the menu first hands back the focus the unmounted field dropped
		if (restore)
			requestAnimationFrame(() =>
				requestAnimationFrame(() =>
					document
						.querySelector<HTMLElement>(`[data-thread-id="${id}"]`)
						?.focus({ preventScroll: true }),
				),
			);
	};

	// Delete is undoable for a few seconds (threads only live on this phone: a misclick would be final).
	const remove = (t: Thread) => {
		// focus moves to the next conversation (or the previous one), never to <body>
		const rows = [
			...document.querySelectorAll<HTMLElement>("[data-thread-id]"),
		];
		const at = rows.findIndex((r) => r.dataset.threadId === t.id);
		const nextId = (rows[at + 1] ?? rows[at - 1])?.dataset.threadId;
		stop(t.id);
		const removed = deleteThread(t.id);
		requestAnimationFrame(() => {
			const next =
				nextId &&
				document.querySelector<HTMLElement>(`[data-thread-id="${nextId}"]`);
			if (next) next.focus({ preventScroll: true });
			else focusFallback();
		});
		if (!removed) return;
		toast("Chat deleted", {
			description: t.title,
			// long enough to reach with the keyboard (Alt+T); hovering or focusing it pauses the timer
			duration: 12000,
			action: {
				label: "Undo",
				onClick: () => restoreThread(removed.thread, removed.index),
			},
		});
	};

	const rename = (t: Thread, card = false) => (
		<RenameInput
			title={t.title}
			card={card}
			onCommit={(v) => {
				renameThread(t.id, v);
				finishEditing(t.id, true);
			}}
			onCancel={() => finishEditing(t.id, true)}
			onBlurCommit={(v) => {
				renameThread(t.id, v);
				finishEditing(t.id, false);
			}}
		/>
	);

	if (!featured && !sections.length) return empty;
	return (
		<>
			{featured ? (
				<div className="relative">
					{editing === featured.id ? (
						rename(featured, true)
					) : (
						<WaitingCard
							thread={featured}
							onRename={() => setEditing(featured.id)}
							onDelete={() => remove(featured)}
						/>
					)}
				</div>
			) : null}
			{sections.map((s) => (
				<Group key={s.label} label={s.label}>
					<ul className={LIST}>
						{s.items.map((t) => (
							<li key={t.id} className="relative">
								{editing === t.id ? (
									rename(t)
								) : (
									<Row
										thread={t}
										running={runs.has(t.id)}
										now={now}
										onRename={() => setEditing(t.id)}
										onDelete={() => remove(t)}
									/>
								)}
							</li>
						))}
					</ul>
				</Group>
			))}
		</>
	);
}

function Row({
	thread: t,
	running,
	now,
	onRename,
	onDelete,
}: {
	thread: Thread;
	running: boolean;
	now: number;
	onRename: () => void;
	onDelete: () => void;
}) {
	const wait = running ? null : waitingFor(t);
	const error = !running && failed(t);
	return (
		<>
			<Link
				to="/coach/c/$threadId"
				params={{ threadId: t.id }}
				data-thread-id={t.id}
				className="flex min-h-14 items-center gap-3 py-3 pr-12 pl-4 outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted"
			>
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="line-clamp-2 font-medium text-[15px] leading-snug">
						{t.title}
					</span>
					{/* shape, not only colour, tells the states apart */}
					{running ? (
						<span className="flex items-center gap-1.5 text-muted-foreground text-xs">
							<LoaderCircleIcon
								className="size-3.5 animate-spin motion-reduce:animate-none"
								aria-hidden="true"
							/>
							Answering…
						</span>
					) : wait ? (
						<span className="flex items-center gap-1.5 text-primary-strong text-xs">
							<span
								className="size-1.5 rounded-full bg-primary"
								aria-hidden="true"
							/>
							{WAITING_LABEL[wait]}
						</span>
					) : error ? (
						<span className="flex items-center gap-1.5 text-destructive text-xs">
							<CircleAlertIcon className="size-3.5" aria-hidden="true" />
							Couldn’t answer
						</span>
					) : null}
				</span>
				<time
					dateTime={new Date(t.updatedAt).toISOString()}
					title={new Date(t.updatedAt).toLocaleString()}
					className="shrink-0 text-muted-foreground text-xs tabular-nums"
				>
					{ago(t.updatedAt, now)}
				</time>
			</Link>
			<ThreadMenu title={t.title} onRename={onRename} onDelete={onDelete} />
		</>
	);
}

/**
 * A conversation that waits for the person (questions to answer, exercises to pick, a plan to review):
 * offered first, so leaving for Today or Plan never loses the thread.
 */
function WaitingCard({
	thread: t,
	onRename,
	onDelete,
}: {
	thread: Thread;
	onRename: () => void;
	onDelete: () => void;
}) {
	const kind = waitingFor(t);
	if (!kind) return null;
	return (
		<>
			<Link
				to="/coach/c/$threadId"
				params={{ threadId: t.id }}
				data-thread-id={t.id}
				// the thread opens on the waiting card, not at its end
				onClick={() => {
					try {
						sessionStorage.setItem(REVEAL_PENDING, "1");
					} catch {}
				}}
				className="flex min-h-16 items-center gap-3 rounded-3xl bg-primary-soft/60 py-3 pr-12 pl-4 outline-none ring-1 ring-primary/30 transition-colors hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring"
			>
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="font-semibold text-[15px]">
						{WAITING_LABEL[kind]}
					</span>
					<span className="line-clamp-2 text-muted-foreground text-sm leading-snug">
						{t.title}
					</span>
				</span>
				<span className="flex shrink-0 items-center gap-0.5 font-medium text-link text-sm">
					Continue
					<ChevronRightIcon className="size-4" aria-hidden="true" />
				</span>
			</Link>
			<ThreadMenu title={t.title} onRename={onRename} onDelete={onDelete} />
		</>
	);
}

function ThreadMenu({
	title,
	onRename,
	onDelete,
}: {
	title: string;
	onRename: () => void;
	onDelete: () => void;
}) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={`Options for ${title}`}
				className="absolute top-1/2 right-1 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
			>
				<EllipsisIcon className="size-5" aria-hidden="true" />
			</DropdownMenuTrigger>
			<DropdownMenuContent side="bottom" align="end">
				<DropdownMenuGroup>
					<DropdownMenuItem onClick={onRename}>
						<PencilIcon />
						Rename
					</DropdownMenuItem>
					<DropdownMenuItem
						variant="destructive"
						onClick={onDelete}
						data-agent-confirm={`Deletes the conversation “${title}”`}
					>
						<Trash2Icon />
						Delete
					</DropdownMenuItem>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

// Inline rename: the title is selected, Enter saves, Escape cancels. The menu that opened it returns
// focus to its trigger as it closes; for a moment after mounting, a blur takes focus back instead of saving.
function RenameInput({
	title,
	card = false,
	onCommit,
	onCancel,
	onBlurCommit,
}: {
	title: string;
	/** the waiting card's field: a card of its own */
	card?: boolean;
	onCommit: (v: string) => void;
	onCancel: () => void;
	onBlurCommit: (v: string) => void;
}) {
	const ref = useRef<HTMLInputElement>(null);
	const mounted = useRef(0);
	const done = useRef(false);
	useEffect(() => {
		mounted.current = performance.now();
		const focus = () => {
			ref.current?.focus();
			ref.current?.select();
		};
		focus();
		const id = setTimeout(focus, 150);
		return () => clearTimeout(id);
	}, []);
	return (
		<InputBase
			ref={ref}
			defaultValue={title}
			aria-label="Rename conversation"
			enterKeyHint="done"
			className={cn(
				"h-14 w-full bg-card px-4 text-[16px] outline-none ring-2 ring-ring ring-inset",
				card && "h-16 rounded-3xl",
			)}
			onKeyDown={(e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					done.current = true;
					onCommit(e.currentTarget.value);
				} else if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					done.current = true;
					onCancel();
				}
			}}
			onBlur={(e) => {
				if (done.current) return;
				if (performance.now() - mounted.current < 400) {
					const el = e.currentTarget;
					requestAnimationFrame(() => el.focus());
					return;
				}
				done.current = true;
				onBlurCommit(e.currentTarget.value);
			}}
		/>
	);
}
