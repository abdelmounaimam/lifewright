import {
	errorText,
	ReadError,
	useRead,
	useWrite,
} from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { FileInput, FileInputTrigger } from "@lifewright/ui/file-input";
import { fieldClass, FormField } from "@lifewright/ui/form";
import { useLast } from "@lifewright/ui/hooks";
import { InputBase } from "@lifewright/ui/input";
import { Anchor } from "@lifewright/ui/link";
import { SheetFoot, ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { Skeleton } from "@lifewright/ui/skeleton";
import { cn } from "@lifewright/ui/utils";
import { ArrowUpRightIcon, ImageUpIcon, PencilLineIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ArrowRightIcon } from "#/components/icons";
import { PieceForm } from "#/components/piece-form";
import { SheetTitle } from "#/components/sheet-title";
import { Loading, SkeletonLine } from "#/components/skeletons";
import type { NewPiece, PieceDraft } from "#/lib/contract";
import { useDressingFor, useRoom } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { PHOTO_TYPES, refusedPhoto } from "#/lib/images";
import { uploadDraftPicture } from "#/lib/pictures";
import {
	addPiece,
	draftFromLink,
	dropDraft,
	getDraft,
	keepDraft,
	removePiece,
} from "#/rack/rack.functions";

/** A link that can be read: http(s) with a host that has a dot. The server checks it again. */
function asUrl(text: string): string | null {
	const raw =
		text.trim().match(/https?:\/\/\S+/)?.[0] ??
		(/^[\w.-]+\.[a-z]{2,}\//i.test(text.trim())
			? `https://${text.trim()}`
			: null);
	if (!raw) return null;
	try {
		const u = new URL(raw);
		return u.hostname.includes(".") ? u.toString() : null;
	} catch {
		return null;
	}
}

/**
 * What the sheet shows, kept in the address so a reload finds it again: "new" to start, "typed" for a piece written by
 * hand, a web address to read at once, or the id of a draft being corrected.
 */
export type Adding = string;

type Props = {
	/** null: closed */
	adding: Adding | null;
	onChange: (adding: Adding | null) => void;
	/** the piece is on the rack */
	onKept: (piece: { id: string }) => void;
};

/** "Add a piece": the link of its page, a screenshot, or by hand. What was read is shown to be corrected, then kept. */
export function AddPiece({ adding, onChange, onKept }: Props) {
	const shown = useLast(adding);
	const typed = shown === "typed";
	const link = shown?.startsWith("http") ? shown : null;
	const draft = shown !== null && shown !== "new" && !typed && !link;
	return (
		<ResponsiveSheet
			open={adding !== null}
			onOpenChange={(open) => !open && onChange(null)}
			title={<SheetTitle>{draft ? "Check it" : "Add a piece"}</SheetTitle>}
			onBack={draft || typed ? () => onChange("new") : undefined}
			backLabel="Another"
			bodyKey={draft ? shown : typed ? "typed" : "new"}
		>
			{draft ? (
				<DraftStep id={shown} onChange={onChange} onKept={onKept} />
			) : typed ? (
				<TypedStep onKept={onKept} />
			) : (
				<StartStep key={link} link={link} onChange={onChange} />
			)}
		</ResponsiveSheet>
	);
}

// ---------- The start ----------

function StartStep({
	link,
	onChange,
}: {
	/** read at once: a page the stylist found */
	link: string | null;
	onChange: (adding: Adding) => void;
}) {
	const [text, setText] = useState(link ?? "");
	const [reading, setReading] = useState<"link" | "picture" | null>(null);
	const [failed, setFailed] = useState<string | null>(null);
	const reads = useRoom().rack?.reads ?? false;
	const url = asUrl(text);

	const read = async (
		what: "link" | "picture",
		of: () => Promise<PieceDraft>,
	) => {
		setReading(what);
		setFailed(null);
		try {
			onChange((await of()).id);
		} catch (e) {
			setFailed(errorText(e));
			setReading(null);
		}
	};

	const asked = useRef(false);
	useEffect(() => {
		if (!link || asked.current) return;
		asked.current = true;
		void read("link", () => draftFromLink({ data: { url: link } }));
	});

	if (reading)
		return (
			<DraftSkeleton
				label={reading === "link" ? "Reading the page" : "Reading the picture"}
			/>
		);
	return (
		<div className="flex flex-col gap-6">
			<form
				className="flex flex-col gap-3"
				onSubmit={(e) => {
					e.preventDefault();
					if (url) void read("link", () => draftFromLink({ data: { url } }));
				}}
			>
				<FormField
					htmlFor="add-url"
					label="The link of its page"
					hint={
						text.trim() && !url
							? "That does not look like a web link yet."
							: "The page is read once: photos, name, price, sizes. You check, then it hangs on your rack."
					}
				>
					<InputBase
						id="add-url"
						type="url"
						inputMode="url"
						autoComplete="off"
						data-autofocus
						className={fieldClass}
						value={text}
						placeholder="https://"
						onChange={(e) => setText(e.target.value)}
					/>
				</FormField>
				<Button type="submit" size="lg" disabled={!url}>
					Read the page <ArrowRightIcon className="size-3.5" />
				</Button>
				{failed && (
					<p role="alert" className="text-meta text-negative">
						{failed}
					</p>
				)}
			</form>

			<div className="flex flex-col gap-3 border-t border-border pt-5">
				<Screenshot
					reads={reads}
					onFile={(file) => read("picture", () => uploadDraftPicture(file))}
				/>
				<Button
					size="lg"
					variant="outline"
					className="justify-start px-5"
					onClick={() => onChange("typed")}
				>
					<PencilLineIcon data-icon="inline-start" />
					Write it by hand
				</Button>
			</div>
			<p className="text-meta text-muted-foreground">
				You can also ask your assistant: “put these jeans on my rack”.
			</p>
		</div>
	);
}

const NO_FILES: File[] = [];

function Screenshot({
	reads,
	onFile,
	className,
}: {
	reads: boolean;
	onFile: (file: File) => void;
	className?: string;
}) {
	const [refused, setRefused] = useState<string | null>(null);
	return (
		<div className={cn("flex flex-col gap-1.5", className)}>
			{/* emptied after each choice: the same picture can be picked again */}
			<FileInput
				accept={PHOTO_TYPES}
				onReject={([no]) => no && setRefused(refusedPhoto(no.file))}
				value={NO_FILES}
				onValueChange={([file], change) => {
					change.cancel();
					setRefused(null);
					if (file) onFile(file);
				}}
			>
				<FileInputTrigger className="pressable inline-flex h-11 w-full cursor-pointer items-center gap-2 rounded-full border border-input bg-card px-5 font-medium text-body outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
					<ImageUpIcon aria-hidden className="size-4" />
					Add a screenshot or a photo
				</FileInputTrigger>
			</FileInput>
			{refused && (
				<p role="alert" className="text-meta text-negative">
					{refused}
				</p>
			)}
			<p className="text-meta text-muted-foreground">
				{reads
					? "The words on it are read with your picture key, for about a cent."
					: "The picture is kept, and you write the name and the price."}
			</p>
		</div>
	);
}

function DraftSkeleton({ label }: { label: string }) {
	return (
		<Loading label={label} className="flex flex-col gap-4">
			<p aria-hidden className="text-body text-muted-foreground">
				{label}…
			</p>
			<div className="flex gap-2 overflow-hidden">
				{[0, 1, 2].map((i) => (
					<Skeleton key={i} className="aspect-[3/4] w-[30%] shrink-0" />
				))}
			</div>
			<SkeletonLine className="text-sm" bar="w-3/4" />
			<Skeleton className="h-11 w-full rounded-xl" />
			<Skeleton className="h-24 w-full rounded-xl" />
			<Skeleton className="h-11 w-full rounded-xl" />
		</Loading>
	);
}

// ---------- A draft ----------

function DraftStep({
	id,
	onChange,
	onKept,
}: {
	id: string;
	onChange: (adding: Adding | null) => void;
	onKept: Props["onKept"];
}) {
	const draft = useRead(id, (id) => getDraft({ data: { id } }));
	const person = useDressingFor();
	const [changed, setChanged] = useState(false);
	const [sending, setSending] = useState(false);
	const reads = useRoom().rack?.reads ?? false;
	const { usd } = useFormat();
	const { run, busy } = useWrite();
	if (draft.error)
		return <ReadError error={draft.error} onRetry={draft.retry} />;
	if (draft.value === undefined || sending)
		return (
			<DraftSkeleton label={sending ? "Reading the picture" : "Loading"} />
		);
	const d = draft.value;
	if (!d)
		return (
			<div className="flex flex-col items-start gap-3">
				<p className="text-body">This one was kept already, or is gone.</p>
				<Button variant="outline" onClick={() => onChange("new")}>
					Add another
				</Button>
			</div>
		);

	const keep = async (piece: NewPiece) => {
		const kept = await run(
			() =>
				keepDraft({
					data: { id: d.id, piece, ...(person && { forOwner: person.id }) },
				}),
			{
				success: person
					? `On the rack of ${person.name}`
					: "It hangs on your rack",
				undo: (r) => removePiece({ data: { id: r.id } }),
				undone: "Taken off the rack",
			},
		);
		if (kept) onKept(kept);
	};

	return (
		<>
			<PieceForm
				form="draft-form"
				start={{ url: d.url, ...d.found }}
				photos={d.photos}
				onChanged={() => setChanged(true)}
				onSave={(piece) => void keep(piece)}
			>
				{d.problem && (
					<div className="flex flex-col gap-3 bg-tile p-4">
						<p role="alert" className="text-body">
							{d.problem}
						</p>
						{/* a picture that could not be read is there already: only its words are missing */}
						{d.photos.length === 0 && (
							<Screenshot
								reads={reads}
								onFile={async (file) => {
									setSending(true);
									const next = await run(() => uploadDraftPicture(file));
									setSending(false);
									if (!next) return;
									void dropDraft({ data: { id: d.id } });
									onChange(next.id);
								}}
							/>
						)}
					</div>
				)}
				{d.already && (
					<div className="flex flex-col items-start gap-2 bg-tile p-4">
						<p className="text-body">
							This link is on your rack already: {d.already.name}.
						</p>
						<Button
							variant="outline"
							onClick={() => d.already && onKept({ id: d.already.id })}
						>
							Show it
						</Button>
					</div>
				)}
				{d.url && d.site && (
					<Anchor
						href={d.url}
						target="_blank"
						rel="noreferrer"
						className="flex w-fit items-center gap-1 text-meta text-muted-foreground hover:text-foreground hover:underline"
					>
						{d.site} <ArrowUpRightIcon className="size-3.5" />
					</Anchor>
				)}
				{d.costUsd > 0 && (
					<p className="text-meta text-muted-foreground">
						Reading it cost {usd(d.costUsd)}.
					</p>
				)}
			</PieceForm>
			<SheetFoot>
				<div className="grid grid-cols-[auto_1fr] gap-2">
					<Button
						size="lg"
						variant="ghost"
						disabled={busy}
						onClick={() => {
							void dropDraft({ data: { id: d.id } });
							onChange(null);
						}}
					>
						{changed ? "Drop it" : "Not this one"}
					</Button>
					<Button type="submit" form="draft-form" size="lg" disabled={busy}>
						{busy ? "Keeping it" : "Keep it"}
					</Button>
				</div>
			</SheetFoot>
		</>
	);
}

// ---------- By hand ----------

function TypedStep({ onKept }: { onKept: Props["onKept"] }) {
	const person = useDressingFor();
	const { run, busy } = useWrite();
	return (
		<>
			<PieceForm
				form="typed-form"
				start={{}}
				onChanged={() => {}}
				onSave={async (piece) => {
					const kept = await run(
						() =>
							addPiece({
								data: { piece, ...(person && { forOwner: person.id }) },
							}),
						{
							success: person
								? `On the rack of ${person.name}`
								: "It hangs on your rack",
							undo: (r) => removePiece({ data: { id: r.id } }),
							undone: "Taken off the rack",
						},
					);
					if (kept) onKept(kept);
				}}
			/>
			<SheetFoot>
				<Button
					type="submit"
					form="typed-form"
					size="lg"
					className="w-full"
					disabled={busy}
				>
					{busy ? "Keeping it" : "Keep it"}
				</Button>
			</SheetFoot>
		</>
	);
}
