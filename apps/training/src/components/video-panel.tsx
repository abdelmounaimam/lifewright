import { storageKey } from "@lifewright/app/identity";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Kbd } from "@lifewright/ui/kbd";
import { ButtonAnchor } from "@lifewright/ui/link";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { ScrollArea } from "@lifewright/ui/scroll-area";
import { Skeleton } from "@lifewright/ui/skeleton";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@lifewright/ui/tooltip";
import { cn } from "@lifewright/ui/utils";
import {
	ExternalLinkIcon,
	FileTextIcon,
	PlayIcon,
	QuoteIcon,
	XIcon,
} from "lucide-react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import type { Passage } from "#/lib/coach";
import { curly, pickEvidence, sentences, tidyCaption } from "#/lib/match";
import { linkAt, siteOf, toSeconds } from "#/lib/protocol";
import type { PlayerTarget } from "#/lib/sources";
import { youtubeId } from "#/lib/youtube";
import { getPassage } from "#/server/coach.functions";

import { formatDate, typeLabel } from "./format";

type Props = {
	target: PlayerTarget | null;
	onChange: (t: PlayerTarget) => void;
	onClose: () => void;
};

const MIN_W = 380;
const DEFAULT_W = 560;
const WIDTH_KEY = storageKey("pane-width");
const maxW = () => Math.max(MIN_W, window.innerWidth * 0.6);
const clampW = (w: number) => Math.round(Math.min(Math.max(w, MIN_W), maxW()));

/** The width the docked pane opens at (the saved one, else about 42% of the window). */
export function paneWidth() {
	try {
		const w = Number(localStorage.getItem(WIDTH_KEY));
		if (w) return clampW(w);
	} catch {}
	return clampW(Math.min(DEFAULT_W, window.innerWidth * 0.42));
}

// Desktop and tablet: a docked, non-modal pane beside the conversation (as chat apps show a document):
// no backdrop, the answer stays readable and clickable while the cited moment plays.
export function VideoPane({
	target,
	onChange,
	onClose,
	onFocusFallback,
}: Props & { target: PlayerTarget; onFocusFallback: () => void }) {
	const [width, setWidth] = useState(DEFAULT_W);
	const heading = useRef<HTMLHeadingElement>(null);
	const returnTo = useRef<HTMLElement | null>(null);

	useEffect(() => setWidth(paneWidth()), []);

	// Focus moves to the pane's title (never into the YouTube iframe, which would swallow Escape). The
	// last chip activated outside the pane is where focus returns on close.
	const key = `${target.source.id}@${target.t ?? ""}`;
	const aside = useRef<HTMLElement>(null);
	useEffect(() => {
		const a = document.activeElement;
		if (
			a instanceof HTMLElement &&
			a !== document.body &&
			!aside.current?.contains(a)
		)
			returnTo.current = a;
		heading.current?.focus({ preventScroll: true });
	}, [key]);

	// Focus goes back to the chip that opened the pane, or to the composer when that chip is gone; the
	// conversation widens again, so the chip is brought back into view.
	const close = useCallback(() => {
		onClose();
		const el = returnTo.current;
		requestAnimationFrame(() => {
			if (el?.isConnected) {
				el.focus({ preventScroll: true });
				el.scrollIntoView({ block: "nearest" });
			} else onFocusFallback();
		});
	}, [onClose, onFocusFallback]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented) return;
			// Escape in the composer stops the answer; in an open menu or dialog it closes that first
			if (
				e.target instanceof HTMLElement &&
				e.target.closest("textarea,input,[role=menu],[role=dialog]")
			)
				return;
			close();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [close]);

	const startDrag = (e: React.PointerEvent) => {
		e.preventDefault();
		const startX = e.clientX;
		const startW = width;
		const move = (ev: PointerEvent) =>
			setWidth(clampW(startW + (startX - ev.clientX)));
		const up = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			document.body.style.cursor = "";
			setWidth((w) => {
				try {
					localStorage.setItem(WIDTH_KEY, String(w));
				} catch {}
				return w;
			});
		};
		document.body.style.cursor = "col-resize";
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	};

	const video = target.source.kind === "video";
	return (
		<aside
			ref={aside}
			aria-label={video ? "Video player" : "Article"}
			className="panel-in relative flex h-full shrink-0 flex-col border-border border-l bg-background"
			style={{ width }}
		>
			{/* resize handle */}
			<div
				role="separator"
				aria-orientation="vertical"
				aria-label="Resize the player"
				aria-valuenow={width}
				aria-valuetext={`Player width ${width} pixels`}
				aria-valuemin={MIN_W}
				aria-valuemax={
					typeof window === "undefined" ? DEFAULT_W : Math.round(maxW())
				}
				tabIndex={0}
				onPointerDown={startDrag}
				onKeyDown={(e) => {
					if (e.key === "ArrowLeft") setWidth((w) => clampW(w + 32));
					if (e.key === "ArrowRight") setWidth((w) => clampW(w - 32));
				}}
				className="group/handle absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize outline-none focus-visible:outline-none"
			>
				<span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover/handle:bg-foreground/20 group-focus-visible/handle:w-0.5 group-focus-visible/handle:bg-foreground/60" />
				<span className="absolute top-1/2 left-1/2 hidden h-8 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/60 group-focus-visible/handle:block" />
			</div>
			<div className="flex h-13 shrink-0 items-center gap-2 border-border/60 border-b px-4">
				<span className="font-medium text-muted-foreground text-sm">
					{video ? "Watching" : "Article"}
				</span>
				<Tooltip>
					<TooltipTrigger
						render={
							<Button
								variant="ghost"
								size="icon-sm"
								className="ml-auto pointer-coarse:size-10"
								aria-label={video ? "Close the player" : "Close the article"}
								onClick={close}
							/>
						}
					>
						<XIcon />
					</TooltipTrigger>
					<TooltipContent side="bottom" className="flex items-center gap-1.5">
						Close <Kbd>Esc</Kbd>
					</TooltipContent>
				</Tooltip>
			</div>
			<ScrollArea className="min-h-0 flex-1">
				<div className="flex flex-col gap-4 p-4">
					<PlayerBody
						target={target}
						onChange={onChange}
						headingRef={heading}
					/>
				</div>
			</ScrollArea>
		</aside>
	);
}

// Phones and narrow tablets: the shared sheet (a bottom drawer under 1024 px). On a phone focus starts
// on its title (never in the iframe). On touch, focus does not return to the chip or the composer,
// which would pop the keyboard.
export function VideoSheet({ target, onChange, onClose }: Props) {
	const s = target?.source;
	const coarse =
		typeof window !== "undefined" &&
		window.matchMedia("(pointer: coarse)").matches;
	return (
		<ResponsiveSheet
			open={Boolean(target)}
			onOpenChange={(o) => !o && onClose()}
			title={s?.title ?? ""}
			description={target ? meta(target) : undefined}
			closeLabel={
				s?.kind === "video" || !s ? "Close the player" : "Close the article"
			}
			returnFocus={!coarse}
			wide
		>
			{s && target ? (
				<div className="flex flex-col gap-3">
					<PlayerBody target={target} onChange={onChange} compact />
				</div>
			) : null}
		</ResponsiveSheet>
	);
}

function meta(target: PlayerTarget) {
	const s = target.source;
	return [typeLabel(s), formatDate(s.date)].join(" · ");
}

function PlayerBody({
	target,
	onChange,
	headingRef,
	compact,
}: {
	target: PlayerTarget;
	onChange: (t: PlayerTarget) => void;
	headingRef?: React.RefObject<HTMLHeadingElement | null>;
	compact?: boolean;
}) {
	const s = target.source;
	const video = s.kind === "video";
	const t = target.t ?? null;
	const start = t ? toSeconds(t) : 0;
	const moments = target.moments ?? [];
	// a timed video needs no query; an article or an untimed video is matched against the answer's sentence
	const passage = usePassage(
		s.id,
		video,
		t,
		video && t ? undefined : target.context,
	);
	const reduceMotion = useReducedMotionPref();
	const found = passage.data?.at ?? null;
	// the answer's sentence for the moment playing (it changes when another moment is picked)
	const context = (t && target.contexts?.[t]) || target.context;

	return (
		<>
			{!compact ? (
				<div className="flex flex-col gap-1">
					<h2
						ref={headingRef}
						tabIndex={-1}
						className="text-balance font-semibold text-base leading-snug outline-none"
					>
						{s.title}
					</h2>
					<p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
						<span>{meta(target)}</span>
						{t ? (
							<span className="inline-flex h-5 items-center gap-1 rounded-full bg-primary-soft px-2 font-medium text-primary-strong tabular-nums">
								<PlayIcon className="size-2.5 fill-current" />
								from {t}
							</span>
						) : null}
					</p>
				</div>
			) : null}
			{video ? (
				// capped by the height on a phone in landscape, so the controls stay on screen
				<div className="mx-auto aspect-video w-full max-w-[calc((100dvh-8rem)*16/9)] shrink-0 overflow-hidden rounded-2xl bg-black ring-1 ring-border">
					<iframe
						key={`${s.id}-${start}`}
						title={`${s.title} (YouTube player)`}
						// reduced motion: cued at the moment, the reader starts it
						src={`https://www.youtube-nocookie.com/embed/${youtubeId(s.url)}?start=${start}${reduceMotion ? "" : "&autoplay=1"}&rel=0&modestbranding=1`}
						allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
						allowFullScreen
						className="size-full"
					/>
				</div>
			) : (
				<ArticleBand site={siteOf(s)} label={typeLabel(s)} />
			)}

			{moments.length > 1 ? (
				<div className="flex flex-col gap-1.5">
					<p className="font-medium text-muted-foreground text-xs">
						Moments cited in this answer
					</p>
					<div className="flex flex-wrap gap-1.5">
						{moments.map((m) => (
							<Button
								key={m}
								size="xs"
								variant={m === t ? "default" : "secondary"}
								aria-pressed={m === t}
								onClick={() => onChange({ ...target, t: m })}
								className="h-7 gap-1 px-2.5 tabular-nums pointer-coarse:h-11 pointer-coarse:px-3.5"
							>
								<PlayIcon className="size-2.5 fill-current" />
								{m}
							</Button>
						))}
					</div>
				</div>
			) : null}

			{/* untimed video citation: the moment that matches the answer, with a jump to it */}
			{video && !t && found ? (
				<Button
					variant="secondary"
					size="sm"
					className="self-start tabular-nums"
					onClick={() => onChange({ ...target, t: found })}
				>
					<PlayIcon className="size-3 fill-current" data-icon="inline-start" />
					Play the matching moment, {found}
				</Button>
			) : null}

			{(video && (t || found || passage.loading)) || !video ? (
				<PassageView
					loading={passage.loading}
					data={passage.data}
					caption={
						video
							? `Their words around ${t ?? found ?? "…"}`
							: passage.data?.matched
								? "The passage cited"
								: "From this source"
					}
					context={context}
					compact={compact}
					article={!video}
				/>
			) : null}

			{s.url ? (
				<ButtonAnchor
					variant={video ? "outline" : "default"}
					className="self-start"
					href={linkAt(s, t)}
					target="_blank"
					rel="noopener noreferrer"
				>
					<ExternalLinkIcon data-icon="inline-start" />
					{video ? "Open on YouTube" : "Read the full article"}
				</ButtonAnchor>
			) : null}
		</>
	);
}

// The title and date are already under the pane's heading: the band only says where the text lives.
function ArticleBand({ site, label }: { site: string | null; label: string }) {
	return (
		<div className="flex h-10 shrink-0 items-center gap-2 rounded-2xl bg-primary-soft px-3 ring-1 ring-border">
			<FileTextIcon className="size-4 text-primary-strong" aria-hidden="true" />
			<span className="font-semibold text-[11px] text-primary-strong tracking-wide">
				{site ?? label}
			</span>
		</div>
	);
}

function useReducedMotionPref() {
	const [reduce, setReduce] = useState(false);
	useEffect(() => {
		const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
		const on = () => setReduce(mq.matches);
		on();
		mq.addEventListener("change", on);
		return () => mq.removeEventListener("change", on);
	}, []);
	return reduce;
}

type Part = {
	text: string;
	key: string;
	block: number;
	line: number;
	item: boolean;
	inFocus: boolean;
};

/** The passage as sentences, by block and line; "- item" lines of an article become list items. */
function splitPassage(blocks: Passage["blocks"]): Part[] {
	const out: Part[] = [];
	blocks.forEach((b, bi) => {
		b.text
			// an empty bullet on its own line ("-\nBeginner: ...") is the marker of the line after it
			.replace(/^[ \t]*[-*•][ \t]*\n+/gm, "- ")
			.split(/\n+/)
			.map((l) => l.trim())
			.filter((l) => l && !/^[-*•]$/.test(l))
			.forEach((l, li) => {
				const item = /^[-*•]\s+/.test(l);
				sentences(l.replace(/^[-*•]\s+/, "").replace(/\*\*|__/g, "")).forEach(
					(text, i) => {
						out.push({
							text,
							key: `${bi}-${li}-${i}`,
							block: bi,
							line: li,
							item,
							inFocus: b.focus,
						});
					},
				);
			});
	});
	return out;
}

function PassageView({
	loading,
	data,
	caption,
	context,
	compact,
	article,
}: {
	loading: boolean;
	data: Passage | null;
	caption: string;
	context?: string;
	compact?: boolean;
	article?: boolean;
}) {
	const [more, setMore] = useState(false);
	const [overflows, setOverflows] = useState(false);
	const [fade, setFade] = useState({ top: false, bottom: false });
	const box = useRef<HTMLDivElement>(null);

	// Sentences of the passage (the statement cited and its neighbours), with the one that backs the
	// answer's paragraph highlighted. Below the threshold nothing is highlighted rather than the wrong
	// line, except for a moment cited to the second: its own first sentence is then what was cited.
	const { parts, hit, tail } = useMemo(() => {
		if (!data?.blocks.length) return { parts: [] as Part[], hit: -1, tail: 0 };
		const list = splitPassage(data.blocks);
		const from = list.findIndex((p) => p.inFocus);
		const focus = list.filter((p) => p.inFocus);
		const best = pickEvidence(
			focus.map((p) => p.text),
			context,
		);
		const pick =
			best.hit >= 0
				? { hit: from + best.hit, tail: best.tail }
				: data.exact
					? { hit: from, tail: 0 }
					: pickEvidence(
							list.map((p) => p.text),
							context,
						);
		// an unpunctuated caption phrase: the highlight runs on into the next phrase of the same line
		const next = list[pick.hit + 1];
		const sameLine =
			pick.hit >= 0 &&
			next &&
			next.block === list[pick.hit].block &&
			next.line === list[pick.hit].line;
		return { parts: list, hit: pick.hit, tail: sameLine ? pick.tail : 0 };
	}, [data, context]);

	const updateFade = useCallback(() => {
		const el = box.current;
		if (!el) return;
		setFade({
			top: el.scrollTop > 2,
			bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 2,
		});
	}, []);

	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		const mark = el.querySelector<HTMLElement>("mark");
		if (more && !compact) {
			// the expanded passage grows above the highlight: keep the line the reader came for in view
			mark?.scrollIntoView({ block: "center", behavior: "smooth" });
			return;
		}
		setOverflows(el.scrollHeight > el.clientHeight + 2);
		// the highlighted sentence sits at about 40% of the window, clear of both fades
		if (mark) {
			const top =
				mark.offsetTop - el.clientHeight * 0.4 + mark.offsetHeight / 2;
			el.scrollTop = Math.max(
				0,
				Math.min(top, el.scrollHeight - el.clientHeight),
			);
		} else el.scrollTop = 0;
		updateFade();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- re-runs when the rendered passage changes; updateFade is stable and `compact` must not re-scroll
	}, [parts, more]);

	const markCls =
		"rounded-sm bg-primary-soft px-0.5 text-foreground [box-decoration-break:clone]";
	const render = (p: Part, i: number) => {
		// a first phrase that starts mid-sentence: a leading ellipsis, its own case kept
		const text = curly(
			tidyCaption(i === 0 && /^[a-z]/.test(p.text) ? `…${p.text}` : p.text),
		);
		let node: React.ReactNode = text;
		// the sentence and the words that complete it are one highlight, without a gap between them
		if (i === hit)
			node = <mark className={markCls}>{tail ? `${text} ` : text}</mark>;
		else if (i === hit + 1 && tail) {
			const w = text.split(" ");
			node = (
				<>
					<mark className={markCls}>{w.slice(0, tail).join(" ")}</mark>
					{w.length > tail ? ` ${w.slice(tail).join(" ")}` : null}
				</>
			);
		}
		return (
			<span key={p.key}>
				{node}
				{i === hit && tail ? null : " "}
			</span>
		);
	};

	// blocks, then lines; consecutive "- item" lines become a real list
	const groups: { key: string; item: boolean; lines: React.ReactNode[][] }[] =
		[];
	parts.forEach((p, i) => {
		const prev = parts[i - 1];
		const sameLine = prev && prev.block === p.block && prev.line === p.line;
		if (sameLine) {
			groups[groups.length - 1].lines.at(-1)?.push(render(p, i));
			return;
		}
		const g = groups.at(-1);
		if (p.item && g?.item) g.lines.push([render(p, i)]);
		else groups.push({ key: p.key, item: p.item, lines: [[render(p, i)]] });
	});
	const body = groups.map((g) =>
		g.item ? (
			<ul
				key={g.key}
				className="flex list-disc flex-col gap-1.5 pl-5 marker:text-muted-foreground/60"
			>
				{g.lines.map((l, j) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: lines of a static passage
					<li key={j}>{l}</li>
				))}
			</ul>
		) : (
			<p key={g.key}>{g.lines[0]}</p>
		),
	);

	// the clamped window: an article fills the pane's free height; in the phone sheet the full passage
	// scrolls inside its own box, so the video above never leaves the screen
	const clamp = more
		? compact
			? "max-h-[40dvh] overflow-y-auto overscroll-contain"
			: ""
		: article
			? "max-h-[min(55vh,26rem)] overflow-hidden"
			: compact
				? "max-h-[9.75rem] overflow-hidden"
				: "max-h-[13rem] overflow-hidden";
	const mask =
		(overflows || more) && clamp
			? fade.top && fade.bottom
				? "[mask-image:linear-gradient(to_bottom,transparent,#000_12%,#000_85%,transparent)]"
				: fade.bottom
					? "[mask-image:linear-gradient(to_bottom,#000_85%,transparent)]"
					: fade.top
						? "[mask-image:linear-gradient(to_bottom,transparent,#000_12%)]"
						: ""
			: "";

	return (
		<figure className="flex flex-col gap-2 rounded-2xl bg-muted/60 p-3.5 ring-1 ring-border">
			<figcaption className="flex min-w-0 items-center gap-1.5 font-medium text-muted-foreground text-xs">
				<QuoteIcon className="size-3.5 shrink-0" />
				<span className="shrink-0">{caption}</span>
			</figcaption>
			{loading ? (
				<div className="flex flex-col gap-1.5">
					<Skeleton className="h-3.5 w-full" />
					<Skeleton className="h-3.5 w-11/12" />
					<Skeleton className="h-3.5 w-4/5" />
				</div>
			) : parts.length ? (
				<>
					<div
						ref={box}
						onScroll={updateFade}
						className={cn(
							"scroll-quiet relative text-[13px] text-muted-foreground leading-relaxed",
							clamp,
							mask,
						)}
					>
						<blockquote
							lang={data?.language}
							dir="auto"
							className="flex flex-col gap-3"
						>
							{body}
						</blockquote>
					</div>
					{overflows || more ? (
						<ButtonBase
							type="button"
							onClick={() => setMore((m) => !m)}
							aria-expanded={more}
							className="self-start rounded font-medium text-foreground/80 text-xs hover:text-foreground pointer-coarse:min-h-11"
						>
							{more ? "Show less" : "Show the full passage"}
						</ButtonBase>
					) : null}
				</>
			) : (
				<p className="text-muted-foreground text-xs">
					The app holds no words for this moment.
				</p>
			)}
			{article ? null : (
				<p className="text-[11px] text-muted-foreground">
					Their exact words, as the app holds them. The time is within a few
					seconds.
				</p>
			)}
		</figure>
	);
}

function usePassage(id: string, video: boolean, t: string | null, q?: string) {
	const [state, setState] = useState<{
		loading: boolean;
		data: Passage | null;
	}>({ loading: false, data: null });
	useEffect(() => {
		// an untimed video opened without an answer sentence: nothing to look up
		if (video && !t && !q) {
			setState({ loading: false, data: null });
			return;
		}
		let live = true;
		setState({ loading: true, data: null });
		void getPassage({ data: { id, t, q: t ? undefined : q?.slice(0, 600) } })
			.catch(() => null)
			.then((data) => {
				if (live) setState({ loading: false, data });
			});
		return () => {
			live = false;
		};
	}, [id, video, t, q]);
	return state;
}
