import { Source, useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Anchor } from "@lifewright/ui/link";
import { Spinner } from "@lifewright/ui/spinner";
import { cn } from "@lifewright/ui/utils";
import { getRouteApi } from "@tanstack/react-router";
import { ArrowUpRightIcon, PlusIcon } from "lucide-react";

import { CheckIcon, CloseIcon } from "#/components/icons";
import type { StylistBlock } from "#/lib/contract";
import { removeNote, restoreNote } from "#/stylist/stylist.functions";

const route = getRouteApi("/_app/stylist/$id");

type Step = Extract<StylistBlock, { type: "step" }>;
type Note = Extract<StylistBlock, { type: "note" }>;
type Notice = Extract<StylistBlock, { type: "notice" }>;

/** A tool at work, one line: a turning square while it runs, a check when done. */
export function StepLine({ block }: { block: Step }) {
	return (
		<p
			className={cn(
				"flex min-w-0 items-center gap-2 text-xs",
				block.status === "running"
					? "text-foreground"
					: block.status === "failed"
						? "text-destructive"
						: "text-muted-foreground",
			)}
			role={block.status === "running" ? "status" : undefined}
		>
			{block.status === "running" ? (
				<Spinner aria-hidden />
			) : block.status === "done" ? (
				<CheckIcon className="size-3.5" />
			) : (
				<CloseIcon className="size-3.5" />
			)}
			<span className="truncate">
				{block.label}
				{block.status === "running" && "…"}
			</span>
		</p>
	);
}

/**
 * remember: "Noted: …" with Undo while the note exists. Whether it does comes from the notes themselves (Profile, What
 * the stylist knows), so a note removed there shows here too; Undo here offers Restore.
 */
export function NoteLine({ block }: { block: Note }) {
	const { notes } = route.useLoaderData();
	const { run, busy } = useWrite();
	const gone = !notes.some((n) => n.id === block.noteId);
	return (
		<div className="flex min-w-0 items-center justify-between gap-3 bg-tile px-3 py-2 text-xs">
			<p
				className={cn("min-w-0", gone && "text-muted-foreground line-through")}
			>
				<span className="caps mr-1.5">Noted</span>
				{block.text}
			</p>
			<Button
				variant="link"
				size="xs"
				disabled={busy}
				onClick={() =>
					void run(() =>
						(gone ? restoreNote : removeNote)({ data: { id: block.noteId } }),
					)
				}
				className="shrink-0 px-0"
			>
				{gone ? "Restore" : "Undo"}
			</Button>
		</div>
	);
}

/** Pages the search of the web gave. A tap on Add reads that page into a draft to check: nothing is kept before. */
export function FoundLinks({
	links,
	onAdd,
}: {
	links: Extract<StylistBlock, { type: "links" }>["links"];
	onAdd: (url: string) => void;
}) {
	return (
		<div className="flex min-w-0 flex-col gap-2">
			<p className="caps text-muted-foreground">
				Found on the web · {links.length} page{links.length === 1 ? "" : "s"}
			</p>
			<ul className="flex flex-col divide-y divide-foreground/10 border-y border-foreground/10">
				{links.map((l) => (
					<li key={l.url} className="flex min-w-0 items-center gap-3 py-2.5">
						<span className="flex min-w-0 flex-1 flex-col gap-0.5">
							<Anchor
								href={l.url}
								target="_blank"
								rel="noreferrer"
								className="line-clamp-2 text-sm leading-snug hover:underline"
							>
								{l.title}
								<ArrowUpRightIcon className="ml-0.5 inline size-3 align-baseline" />
							</Anchor>
							<span className="truncate text-xs text-muted-foreground">
								{l.site}
							</span>
							{l.why && (
								<span className="text-xs leading-relaxed">{l.why}</span>
							)}
						</span>
						<ButtonBase
							onClick={() => onAdd(l.url)}
							aria-label={`Add to your rack: ${l.title}`}
							className="caps flex h-9 shrink-0 items-center gap-1.5 px-3 ring-1 ring-foreground/25 ring-inset transition hover:ring-foreground pointer-coarse:h-11"
						>
							<PlusIcon className="size-3.5" />
							Add
						</ButtonBase>
					</li>
				))}
			</ul>
			<p className="text-xs text-muted-foreground">
				The price is on the page, not here. Add reads it once and shows it to
				you first.
			</p>
		</div>
	);
}

/** What someone they trust said, with its place. */
export function SaidBy({
	source,
}: {
	source: Extract<StylistBlock, { type: "source" }>["source"];
}) {
	return (
		<div className="border-l-2 border-foreground/20 pl-3">
			<p className="text-sm leading-relaxed">{source.says}</p>
			<Source source={source} />
		</div>
	);
}

/** A system line that is not the stylist speaking (stopped, interrupted, a limit). */
export function NoticeLine({ block }: { block: Notice }) {
	return (
		<p
			className={cn(
				"border-l-2 py-0.5 pl-3 text-xs",
				block.kind === "error"
					? "border-destructive text-destructive"
					: "border-foreground/20 text-muted-foreground",
			)}
		>
			{block.text}
		</p>
	);
}
