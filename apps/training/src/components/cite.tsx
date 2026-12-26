import { Badge } from "@lifewright/ui/badge";
import { ButtonBase } from "@lifewright/ui/button";
import { HoverCardTrigger } from "@lifewright/ui/hover-card";
import { cn } from "@lifewright/ui/utils";
import {
	CircleCheckIcon,
	FileTextIcon,
	HistoryIcon,
	PlayIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import {
	InlineCitation,
	InlineCitationCard,
	InlineCitationCardBody,
	InlineCitationSource,
} from "#/components/ai-elements/inline-citation";
import type { CiteFlags } from "#/lib/cite-text";
import { shortTitle, useCanHover } from "#/lib/humanize";
import {
	siteOf,
	type SourceMeta,
	toSeconds,
	youtubeThumb,
} from "#/lib/protocol";
import { usePlaying, useSources } from "#/lib/sources";

import { formatDate, typeLabel } from "./format";

// a timestamp in the first seconds means "the video", not a moment
const isWhole = (t: string | null) => !t || toSeconds(t) < 10;

const TWO_YEARS = 730 * 86400000;
/** The year of a source older than about two years, shown in its chip so an old figure never reads as current. */
export function oldYear(s: SourceMeta) {
	if (!s.date) return null;
	const at = Date.parse(s.date);
	return Number.isFinite(at) && Date.now() - at > TWO_YEARS
		? s.date.slice(0, 4)
		: null;
}

/**
 * The paragraph (or list item, or table row) around a chip, without the chips' own labels, so the
 * player can find and highlight the cited passage.
 */
function contextOf(el: Element) {
	const block = el.closest("p,li,tr,blockquote");
	if (!block) return undefined;
	const copy = block.cloneNode(true) as Element;
	for (const c of copy.querySelectorAll("[data-cite]")) c.remove();
	return (
		copy.textContent?.replace(/\s+/g, " ").trim().slice(0, 600) || undefined
	);
}

/** The answer's sentence for every moment of one source, so switching moment in the player re-matches. */
function contextsOf(el: HTMLElement, id: string) {
	const out: Record<string, string> = {};
	const root = el.closest("[data-msg-id]") ?? document;
	for (const b of root.querySelectorAll<HTMLElement>("[data-cite-id]")) {
		const t = b.dataset.citeT;
		if (b.dataset.citeId !== id || !t || out[t]) continue;
		const c = contextOf(b);
		if (c) out[t] = c;
	}
	return out;
}

const fold = (s: string) =>
	s
		.toLowerCase()
		.replace(/[“”"’']/g, "")
		.replace(/\s+/g, " ");

// The chip is the product's main feature: a tinted pill "1 ▶ 07:07" that opens the video at that moment.
// The number matches the numbered source card under the answer, so a reader can tell sources apart.
// When the agent uses a citation as the object of a sentence ("see [[x]]"), the chip names the video.
export function Cite({
	id,
	t,
	flags,
}: {
	id: string;
	t: string | null;
	flags?: CiteFlags;
}) {
	const { lookup, open, highlight, index, moments, verified } = useSources();
	const playing = usePlaying();
	const canHover = useCanHover();
	const ref = useRef<HTMLButtonElement>(null);
	// the sentence already names the source ("their article “A Week of Rest” says"): the chip shows its number
	// and icon only, the title would read twice on one line
	const [named, setNamed] = useState(false);
	const s = lookup(id);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el || !s) return;
		// the block's words without this chip's own label
		const block = fold(el.closest("p,li,td")?.textContent ?? "").replace(
			fold(el.textContent ?? ""),
			" ",
		);
		// the first four words of the title (or 28 characters), enough to tell it is named
		const words = fold(shortTitle(s.title, 200)).split(" ");
		const head =
			words.length >= 4
				? words.slice(0, 4).join(" ")
				: words.join(" ").slice(0, 28);
		setNamed(head.length > 12 && block.includes(head));
	}, [s]);
	if (!s) return null;
	const n = index(id);
	const article = s.kind === "article";
	const at = isWhole(t) ? null : t;
	const old = oldYear(s);
	// the year shows on the first chip of a source; repeating it on every later chip is noise
	const year = flags?.again ? null : old;
	const titled = Boolean(flags?.title) && !named;
	// a source the sentence names: a short label, never the title twice
	const compact = named;
	// A footnote chip stays as compact as a video chip: "2 [doc] Article", the title is in the hover card
	// and the source card. A chip used as the object of a sentence ("see [[x]]") names the source; a
	// whole-video citation names the video ("Video" told the reader nothing).
	const label = named
		? at
		: titled
			? `${shortTitle(s.title, 38)}${at ? ` · ${at}` : ""}`
			: article
				? typeLabel(s)
				: (at ?? shortTitle(s.title, 26));
	// the chip whose moment is in the player
	const active = Boolean(
		playing && playing.id === id && (playing.t ?? null) === at,
	);
	const Icon = article ? FileTextIcon : PlayIcon;
	const go = (el: HTMLElement) =>
		open({
			source: s,
			t: at,
			moments: moments(id),
			context: contextOf(el),
			contexts: contextsOf(el, id),
			anchor: ref.current ?? el,
		});
	const name = `Source ${n ?? ""}: ${s.title}${at ? `, at ${at}` : ""}${old ? `, from ${old}` : ""}. ${article ? "Open" : "Play"}`;

	const chip = (
		<ButtonBase
			ref={ref}
			type="button"
			data-cite
			data-cite-id={id}
			data-cite-t={at ?? undefined}
			onClick={(e) => go(e.currentTarget)}
			aria-label={name}
			aria-current={active || undefined}
			className={cn(
				// baseline-aligned, negative vertical margin: the line height does not grow on lines with a chip
				"relative inline-flex h-6 min-w-6 -my-1 max-w-full cursor-pointer items-center gap-1 whitespace-nowrap rounded-full bg-primary-soft px-1.5 align-baseline font-medium text-[12px] text-primary-strong tabular-nums leading-none transition-colors hover:bg-primary/20",
				!titled && "ml-1",
				// bigger invisible hit area on touch, without changing the layout
				'after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[""]',
				"focus-visible:outline-2 focus-visible:outline-offset-1",
				highlight === id && "bg-primary/20",
				active && "bg-primary/20 ring-1 ring-primary/70",
			)}
		>
			{n ? <span className="-mr-px font-normal text-[11px]">{n}</span> : null}
			<Icon
				className={cn("size-2.5 shrink-0", !article && "fill-current")}
				aria-hidden="true"
			/>
			{label ? (
				<span className={cn((titled || !at) && !compact && "min-w-0 truncate")}>
					{label}
				</span>
			) : null}
			{year ? <span className="font-normal text-[11px]">· {year}</span> : null}
		</ButtonBase>
	);

	// Touch: no hover card (it would open on focus and stay over the answer); a tap opens the player.
	if (!canHover) return chip;

	return (
		<InlineCitation>
			<InlineCitationCard>
				<HoverCardTrigger delay={300} closeDelay={120} render={chip} />
				<InlineCitationCardBody className="w-80 overflow-hidden p-0">
					<CardBody
						s={s}
						t={at}
						old={old}
						checked={verified(id, at)}
						onOpen={(el) => go(el)}
					/>
				</InlineCitationCardBody>
			</InlineCitationCard>
		</InlineCitation>
	);
}

function CardBody({
	s,
	t,
	old,
	checked,
	onOpen,
}: {
	s: SourceMeta;
	t: string | null;
	old: string | null;
	checked: boolean;
	onOpen: (el: HTMLElement) => void;
}) {
	const site = siteOf(s);
	return (
		<ButtonBase
			type="button"
			onClick={(e) => onOpen(e.currentTarget)}
			tabIndex={-1}
			className="group block w-full text-left"
		>
			{s.kind === "video" ? (
				<div className="relative aspect-video w-full overflow-hidden bg-muted">
					<img
						src={youtubeThumb(s)}
						alt=""
						loading="lazy"
						className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
					/>
					<span className="absolute inset-0 grid place-items-center">
						<span className="grid size-10 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-transform group-hover:scale-105">
							<PlayIcon className="size-4 translate-x-px fill-current" />
						</span>
					</span>
					{t ? (
						<Badge className="absolute right-2 bottom-2 rounded bg-black/75 text-white tabular-nums">
							{t}
						</Badge>
					) : null}
				</div>
			) : null}
			<div className="flex gap-3 p-3">
				{s.kind === "article" ? (
					<span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-strong">
						<FileTextIcon className="size-5" />
					</span>
				) : null}
				<InlineCitationSource
					className="min-w-0 [&_h4]:line-clamp-2 [&_h4]:whitespace-normal [&_h4]:leading-snug"
					title={s.title}
					description={`${typeLabel(s)} · ${formatDate(s.date)}${s.kind === "article" && site ? ` · ${site}` : ""}`}
				>
					{old ? (
						<p className="flex items-center gap-1 pt-0.5 text-muted-foreground text-xs">
							<HistoryIcon className="size-3.5" aria-hidden="true" />
							Said in {formatDate(s.date)}, over two years ago
						</p>
					) : null}
					{checked ? (
						<p className="flex items-center gap-1 pt-0.5 text-muted-foreground text-xs">
							<CircleCheckIcon
								className="size-3.5 text-success"
								aria-hidden="true"
							/>
							Exact words checked at this moment
						</p>
					) : null}
				</InlineCitationSource>
			</div>
		</ButtonBase>
	);
}
