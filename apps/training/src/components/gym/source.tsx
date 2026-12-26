// Where a choice comes from: the moment of a video that says it (a thumbnail that turns into the player,
// cued to the second) or the exact words with their link. Plus everything the coach said about one
// exercise, the newest first. Both come from what the app holds of the people this person follows: when it
// holds nothing, or no longer has a statement, nothing is drawn.

import { cachedRead } from "@lifewright/app/screen";
import { AspectRatio } from "@lifewright/ui/aspect-ratio";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Anchor } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import {
	ChevronDownIcon,
	ExternalLinkIcon,
	PlayIcon,
	QuoteIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { formatDate } from "#/components/format";
import type { Ref } from "#/gym/program";
import { possessive, useCoach } from "#/lib/coach";
import { linkAt, toSeconds, youtubeThumb } from "#/lib/protocol";
import { isTime, youtubeId } from "#/lib/youtube";
import { getNotes, getSource } from "#/server/coach.functions";

import { CARD, Group } from "./group";

type Source = NonNullable<Awaited<ReturnType<typeof getSource>>>;
type Place = Pick<Source, "said" | "source">;
type Note = Awaited<ReturnType<typeof getNotes>>["notes"][number];

/**
 * An answer of the server, by its key: undefined while it is read. The last one is kept on the device, so
 * it opens at the gym with no signal.
 */
function useKept<T>(key: string | null, read: () => Promise<T>) {
	const [state, setState] = useState<{ key: string; value: T } | null>(null);
	const [failed, setFailed] = useState(false);
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		if (key === null) return;
		let live = true;
		setFailed(false);
		cachedRead(key, read)
			.then((value) => live && setState({ key, value }))
			.catch(() => live && setFailed(true));
		return () => {
			live = false;
		};
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `read`; attempt is the Retry button
	}, [key, attempt]);
	return {
		value: state && state.key === key ? state.value : undefined,
		failed,
		retry: () => setAttempt((n) => n + 1),
	};
}

/** The statement behind a choice; null when there is none, undefined while it is read. */
export function useSource(
	refv: Pick<Ref, "id"> | undefined,
): Source | null | undefined {
	const { held } = useCoach();
	const id = held && refv ? refv.id : null;
	const { value, failed } = useKept(id && `source:${id}`, () =>
		getSource({ data: { id: id ?? "" } }),
	);
	return id === null || failed ? null : value;
}

/** The statement a choice rests on. Replaced since: what they say today comes first, and it is said. */
export function SourceMoment({
	source,
	title,
}: {
	source: Source;
	title?: string;
}) {
	if (!source.now) return <Place place={source} title={title} />;
	return (
		<div className="flex flex-col gap-2">
			<p className="px-1 text-pretty text-sm leading-snug">
				<strong>Their view changed.</strong> Today:{" "}
				<span lang={source.now.said.language} dir="auto">
					{source.now.said.says}
				</span>
			</p>
			<Place place={source.now} title={title} />
			<p className="px-1 text-pretty text-muted-foreground text-sm leading-snug">
				This was chosen on what they said before:{" "}
				<span lang={source.said.language} dir="auto">
					{source.said.says}
				</span>
			</p>
			<Place place={source} title={title} />
		</div>
	);
}

function Place({
	place: { said, source },
	title,
}: {
	place: Place;
	title?: string;
}) {
	const [playing, setPlaying] = useState(false);
	const id = youtubeId(source.url);
	const t = isTime(said.place) ? said.place : null;
	const start = t ? toSeconds(t) : 0;
	const label = `${said.voice} in “${source.title}”, ${formatDate(source.date)}`;
	return (
		<figure className="overflow-hidden rounded-3xl bg-card ring-1 ring-border">
			{id ? (
				<AspectRatio ratio={16 / 9} className="bg-black">
					{playing ? (
						<iframe
							title={`${title ?? source.title} (YouTube player)`}
							src={`https://www.youtube-nocookie.com/embed/${id}?start=${start}&autoplay=1&rel=0&playsinline=1`}
							allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
							allowFullScreen
							className="absolute inset-0 size-full"
						/>
					) : (
						<ButtonBase
							type="button"
							onClick={() => setPlaying(true)}
							aria-label={`Play ${said.voice}${t ? ` at ${t}` : ""}: ${source.title}`}
							className="group absolute inset-0 block size-full cursor-pointer"
						>
							<img
								src={youtubeThumb(id, "hq")}
								alt=""
								loading="lazy"
								className="size-full object-cover"
							/>
							<span className="absolute inset-0 grid place-items-center bg-black/25 transition-colors group-hover:bg-black/35">
								<span className="grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg">
									<PlayIcon className="ml-0.5 size-6 fill-current" />
								</span>
							</span>
							{t ? (
								<span className="absolute right-2 bottom-2 rounded-md bg-black/75 px-1.5 py-0.5 font-medium text-white text-xs tabular-nums">
									{t}
								</span>
							) : null}
						</ButtonBase>
					)}
				</AspectRatio>
			) : (
				<blockquote
					dir="auto"
					className="flex gap-2.5 px-3 pt-3 text-pretty text-sm leading-snug"
				>
					<QuoteIcon
						className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
						aria-hidden="true"
					/>
					“{said.quote}”
				</blockquote>
			)}
			<figcaption className="flex items-start justify-between gap-3 px-3 py-2.5">
				<span dir="auto" className="text-pretty text-sm leading-snug">
					{label}
				</span>
				{source.url ? (
					<Anchor
						href={linkAt(source, t)}
						target="_blank"
						rel="noopener noreferrer"
						className="-m-2 inline-flex shrink-0 items-center gap-1 p-2 text-muted-foreground text-xs hover:text-foreground"
						aria-label={id ? "Open on YouTube" : "Open the source"}
					>
						{id ? "YouTube" : "Open"} <ExternalLinkIcon className="size-3.5" />
					</Anchor>
				) : null}
			</figcaption>
		</figure>
	);
}

/** The same, from the reference alone: a line while it is read, or when it is no longer there. */
export function Moment({
	refv,
	title,
	id,
	className,
}: {
	refv: Pick<Ref, "id">;
	title?: string;
	id?: string;
	className?: string;
}) {
	const source = useSource(refv);
	return (
		<div id={id} className={className}>
			{source ? (
				<SourceMoment source={source} title={title} />
			) : (
				<p className="text-muted-foreground text-xs">
					{source === undefined
						? "Loading the source…"
						: "The app no longer holds this source."}
				</p>
			)}
		</div>
	);
}

/** The group "Why this exercise", when the app holds the statement it rests on. */
export function WhyGroup({
	refv,
	label,
	title,
}: {
	refv: Ref | undefined;
	label: string;
	title: string;
}) {
	const source = useSource(refv);
	if (!source) return null;
	return (
		<Group label={label}>
			<SourceMoment source={source} title={title} />
		</Group>
	);
}

const KIND: Record<string, { label: string; cls: string }> = {
	advice: { label: "Advice", cls: "bg-success/12 text-success" },
	method: { label: "Method", cls: "bg-success/12 text-success" },
	warning: { label: "Warning", cls: "bg-destructive/12 text-destructive" },
};
const OTHER = "bg-secondary text-muted-foreground";
const KIND_LABEL: Record<string, string> = {
	fact: "Fact",
	principle: "Principle",
	opinion: "Opinion",
};

/** Everything the coach said about the exercise that still holds. Nothing when the app holds nobody. */
export function NotesGroup({ name }: { name: string }) {
	const { held } = useCoach();
	if (!held) return null;
	return (
		<Group label={`Everything ${held.name} said about ${name}`}>
			<Notes exercise={name} />
		</Group>
	);
}

function Notes({
	exercise,
	initial = 3,
}: {
	exercise: string;
	initial?: number;
}) {
	const { name } = useCoach();
	const { value, failed, retry } = useKept(`notes:${exercise}`, () =>
		getNotes({ data: { exercise } }),
	);
	const [all, setAll] = useState(false);
	if (failed && !value)
		return (
			<div className="flex items-center gap-3 text-muted-foreground text-sm">
				<p className="flex-1">
					Couldn’t load {possessive(name)} notes. Check your connection.
				</p>
				<Button variant="outline" className="h-11" onClick={retry}>
					Retry
				</Button>
			</div>
		);
	if (!value)
		return (
			<p className="text-muted-foreground text-sm">
				Loading {possessive(name)} notes…
			</p>
		);
	const { notes } = value;
	if (!notes.length)
		return (
			<p className="px-4 text-muted-foreground text-sm">
				Nothing the app holds from {name} speaks of this one.
			</p>
		);
	const shown = all ? notes : notes.slice(0, initial);
	return (
		<div className="flex flex-col gap-2">
			<p className="px-4 text-muted-foreground text-xs">Newest first.</p>
			<ul
				className={cn(
					CARD,
					"flex flex-col divide-y divide-border overflow-hidden",
				)}
			>
				{shown.map((n) => (
					<NoteRow key={n.id} n={n} />
				))}
			</ul>
			{notes.length > initial ? (
				<ButtonBase
					type="button"
					onClick={() => setAll((x) => !x)}
					className="inline-flex h-11 items-center justify-center gap-1 rounded-full text-muted-foreground text-sm hover:bg-muted"
				>
					{all ? "Show less" : `Show all ${notes.length}`}
					<ChevronDownIcon
						className={cn("size-4 transition-transform", all && "rotate-180")}
					/>
				</ButtonBase>
			) : null}
		</div>
	);
}

function NoteRow({ n }: { n: Note }) {
	const kind = KIND[n.kind];
	const video = youtubeId(n.link) !== null;
	const where = (
		<>
			{video ? <PlayIcon className="size-3" /> : null}
			<span dir="auto" className="line-clamp-1 min-w-0">
				{n.title}
			</span>
			<span className="shrink-0 whitespace-nowrap tabular-nums">
				· {n.place}
			</span>
		</>
	);
	return (
		<li className="flex flex-col gap-1.5 px-3 py-3">
			<div className="flex items-center gap-2 text-xs">
				<span
					className={cn(
						"rounded-full px-2 py-0.5 font-medium",
						kind?.cls ?? OTHER,
					)}
				>
					{kind?.label ?? KIND_LABEL[n.kind] ?? "Said"}
				</span>
				{n.guest ? (
					<span className="text-muted-foreground">{n.voice}, a guest</span>
				) : null}
				<span className="ml-auto text-muted-foreground tabular-nums">
					{n.date === "unknown" ? "no date" : n.date.slice(0, 7)}
				</span>
			</div>
			<p
				className="text-pretty text-sm leading-snug"
				lang={n.language}
				dir="auto"
			>
				{n.says}
			</p>
			{n.link ? (
				<Anchor
					href={n.link}
					target="_blank"
					rel="noopener noreferrer"
					className="-my-1.5 inline-flex min-h-11 items-center gap-1.5 self-start text-link text-xs underline-offset-2 hover:underline"
				>
					{where}
				</Anchor>
			) : (
				<p className="flex items-center gap-1.5 text-muted-foreground text-xs">
					{where}
				</p>
			)}
		</li>
	);
}
