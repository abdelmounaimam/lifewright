import { AspectRatio } from "@lifewright/ui/aspect-ratio";
import { Badge } from "@lifewright/ui/badge";
import { Button } from "@lifewright/ui/button";
import { ButtonBase } from "@lifewright/ui/button";
import { PlayIcon, ScrollTextIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";

import { playInline, stopInline, useInlinePlaying } from "#/lib/inline-player";
import { toSeconds, youtubeThumb } from "#/lib/protocol";
import { smartQuotes } from "#/lib/rehype-answer";
import { useSources } from "#/lib/sources";
import { youtubeId } from "#/lib/youtube";

import { formatDate, typeLabel } from "./format";

// A moment worth watching, inside the answer: the thumbnail first (no YouTube code or cookie before a
// click), then the player in place, cued to that second. The docked player (a bottom sheet on a phone)
// stays one click away, for their exact words around the moment.
export function WatchEmbed({
	id,
	t,
	caption,
}: {
	id: string;
	t: string | null;
	caption: string;
}) {
	const { lookup, open, index, moments } = useSources();
	const key = useId();
	const playing = useInlinePlaying() === key;
	const figure = useRef<HTMLElement>(null);
	const frame = useRef<HTMLIFrameElement>(null);
	const s = lookup(id);

	// leaving the conversation (or a regenerate) frees the "one video at a time" slot
	useEffect(() => () => stopInline(key), [key]);
	// the thumbnail button is gone once the player loads: focus goes to the player, not to the page
	useEffect(() => {
		if (playing) frame.current?.focus({ preventScroll: true });
	}, [playing]);

	// an id the answer has no source for, or an article: nothing to play
	if (!s || s.kind !== "video") return null;
	const start = t ? toSeconds(t) : 0;
	const n = index(id);
	const where = `${s.title}${t ? ` at ${t}` : ""}`;

	return (
		<figure
			ref={figure}
			data-watch
			className="fade-in w-full max-w-[32rem] overflow-hidden rounded-xl bg-card ring-1 ring-border"
		>
			<AspectRatio ratio={16 / 9} className="bg-black">
				{playing ? (
					<iframe
						ref={frame}
						title={`${s.title} (YouTube player)`}
						src={`https://www.youtube-nocookie.com/embed/${youtubeId(s.url)}?start=${start}&autoplay=1&rel=0`}
						allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
						allowFullScreen
						className="absolute inset-0 size-full"
					/>
				) : (
					<ButtonBase
						type="button"
						onClick={() => playInline(key)}
						aria-label={`Play ${where}`}
						className="group/play absolute inset-0 block size-full cursor-pointer -outline-offset-2"
					>
						<img
							src={youtubeThumb(s, "hq")}
							alt=""
							loading="lazy"
							className="size-full object-cover transition-transform duration-300 group-hover/play:scale-[1.02]"
						/>
						<span className="absolute inset-0 grid place-items-center bg-black/10 transition-colors group-hover/play:bg-black/25">
							<span className="grid size-14 place-items-center rounded-full bg-black/65 text-white backdrop-blur-sm transition-transform group-hover/play:scale-105">
								<PlayIcon
									className="size-6 translate-x-0.5 fill-current"
									aria-hidden="true"
								/>
							</span>
						</span>
						{t ? (
							<Badge className="absolute right-2 bottom-2 rounded bg-black/75 text-white tabular-nums">
								{t}
							</Badge>
						) : null}
					</ButtonBase>
				)}
			</AspectRatio>
			<figcaption className="flex flex-col gap-1 p-3">
				<p className="flex gap-1.5 font-medium text-[13px] text-foreground leading-snug">
					{/* the same number as the chips and the source card of this video */}
					{n ? (
						<span
							className="mt-px grid size-4 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-[10px] text-primary-strong tabular-nums"
							aria-hidden="true"
						>
							{n}
						</span>
					) : null}
					<span className="line-clamp-2 min-w-0">{s.title}</span>
				</p>
				<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
					<p className="text-[11px] text-muted-foreground">
						{typeLabel(s)} · {formatDate(s.date)}
					</p>
					<Button
						size="xs"
						variant="ghost"
						onClick={() =>
							open({
								source: s,
								t,
								moments: moments(id),
								context: caption || undefined,
								anchor: figure.current,
							})
						}
						aria-label={`Open ${where} in the player, with their words`}
						className="-mr-1.5 text-muted-foreground hover:text-foreground pointer-coarse:h-11 pointer-coarse:px-3"
					>
						<ScrollTextIcon data-icon="inline-start" />
						Open with their words
					</Button>
				</div>
				{caption ? (
					<p className="text-[13px] text-foreground/85 leading-snug">
						{smartQuotes(caption)}
					</p>
				) : null}
			</figcaption>
		</figure>
	);
}
