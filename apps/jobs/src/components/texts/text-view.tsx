// One text, whole: what was asked, what the checks found, the words with what they changed in them, the
// facts it rests on, their yes, their marks. The same in the list of texts and in an application.

import { useWrite } from "@lifewright/app/screen";
import { Alert } from "@lifewright/ui/alert";
import { Button } from "@lifewright/ui/button";
import { areaClass, FormField } from "@lifewright/ui/form";
import { Segmented } from "@lifewright/ui/segmented";
import { SelectField } from "@lifewright/ui/select-field";
import { toast } from "@lifewright/ui/sonner";
import { StatusPill } from "@lifewright/ui/status-pill";
import { TextareaBase } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import { Part } from "@lifewright/ui/well";
import {
	CheckIcon,
	CopyIcon,
	PencilIcon,
	SendIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useId, useMemo, useState } from "react";

import type { Claim, Fact, TextRow } from "#/jobs/contract";
import { wordDiff } from "#/jobs/engine/diff";
import { CHANNEL } from "#/jobs/words";
import { useKept } from "#/lib/kept";
import { useFormat } from "#/lib/use-format";
import {
	agree,
	linkFact,
	saveFact,
	setWords,
	simply,
} from "#/server/api.functions";

import { Words } from "../bits";
import { MarkForm, MarkGiven } from "./mark-form";

export const wordsOf = (t: TextRow) => t.final ?? t.draft;

export function TextStatus({ text }: { text: TextRow }) {
	const { shortDay } = useFormat();
	if (text.status === "sent")
		return (
			<StatusPill status="neutral" icon={SendIcon}>
				Sent{text.sentOn ? ` ${shortDay(text.sentOn)}` : ""}
			</StatusPill>
		);
	return text.status === "agreed" ? (
		<StatusPill status="good">You agreed, not sent</StatusPill>
	) : (
		<StatusPill status="info" icon={PencilIcon}>
			{text.writtenBy === "person" ? "Draft, not sent" : "To read, not sent"}
		</StatusPill>
	);
}

/** What changed between the two, a word at a time. */
export function Changes({ before, after }: { before: string; after: string }) {
	const runs = useMemo(() => wordDiff(before, after), [before, after]);
	return (
		<Words>
			{runs.map(({ op, text }, i) =>
				op === "same" ? (
					<span key={i}>{text}</span>
				) : op === "gone" ? (
					<del
						key={i}
						className="bg-negative-soft text-negative decoration-negative/60"
					>
						{text}
					</del>
				) : (
					<ins key={i} className="bg-positive-soft text-positive no-underline">
						{text}
					</ins>
				),
			)}
		</Words>
	);
}

const NEW_FACT = "new";

function ClaimRow({ claim, facts }: { claim: Claim; facts: readonly Fact[] }) {
	const { run, busy } = useWrite();
	const link = (factId: string | null) =>
		linkFact({ data: { claimId: claim.id, factId } });
	const pick = (value: string) =>
		void run(
			async () => {
				if (value !== NEW_FACT) return { was: await link(value), added: null };
				const fact = await saveFact({
					data: { title: claim.says, confirmed: true },
				});
				return { was: await link(fact.id), added: fact.id };
			},
			{
				success: value === NEW_FACT ? "Added to your facts" : "Linked",
				undo: async ({ was, added }) => {
					await linkFact({ data: was });
					if (added) await simply("removeFact", added);
				},
			},
		);
	const confirm = () => {
		const fact = facts.find((f) => f.id === claim.fact?.id);
		if (!fact) return;
		const { id, kind, title, body, proof } = fact;
		const same = { id, kind, title, body, proof };
		void run(() => saveFact({ data: { ...same, confirmed: true } }), {
			success: "Confirmed",
			undo: () => saveFact({ data: { ...same, confirmed: false } }),
		});
	};
	const holds = claim.fact?.confirmed;
	const Icon = holds ? CheckIcon : TriangleAlertIcon;
	return (
		<li className="flex items-start gap-2.5 py-2.5">
			<Icon
				className={cn(
					"mt-0.5 size-4 shrink-0",
					holds ? "text-positive" : "text-caution",
				)}
				aria-hidden="true"
			/>
			<div className="flex min-w-0 flex-1 flex-col gap-1.5">
				<span className="text-body">{claim.says}</span>
				{claim.fact ? (
					<span className="text-meta text-muted-foreground">
						{holds ? "From: " : "Not confirmed yet: "}
						{claim.fact.title}
					</span>
				) : (
					<SelectField
						aria-label={`What “${claim.says}” rests on`}
						value={null}
						placeholder="It rests on nothing. Choose…"
						options={[
							...facts.map((f) => ({ value: f.id, label: f.title })),
							{ value: NEW_FACT, label: "It is true: add it to my facts" },
						]}
						onChange={pick}
					/>
				)}
			</div>
			{claim.fact && !holds ? (
				<Button size="sm" variant="outline" disabled={busy} onClick={confirm}>
					It is true
				</Button>
			) : null}
		</li>
	);
}

export function TextView({
	text,
	facts,
	onSent,
	onRemoved,
}: {
	text: TextRow;
	facts: readonly Fact[];
	/** says that it left: the application knows what else goes with it */
	onSent?: () => void;
	onRemoved?: () => void;
}) {
	const id = useId();
	const { number } = useFormat();
	const { run, busy } = useWrite();
	const words = wordsOf(text);
	const [view, setView] = useState<"words" | "changes">("words");
	const [typed, setTyped, forget] = useKept<string | null>(
		`words:${text.id}`,
		null,
	);
	const [marking, setMarking] = useState(false);
	const sent = text.status === "sent";
	const changed = text.final !== null;
	const editing = typed !== null;
	const length = (editing ? typed : words).length;
	const over = text.maxChars !== null && length > text.maxChars;

	const saveWords = async () => {
		if (!typed?.trim()) return;
		const done = await run(
			() => setWords({ data: { id: text.id, words: typed } }),
			{
				success: sent ? "Corrected" : "Your words are kept",
				undo: async () => {
					await setWords({ data: { id: text.id, words } });
					if (text.status === "agreed")
						await agree({ data: { id: text.id, words } });
				},
			},
		);
		if (done) forget();
	};
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(words);
			toast.success("Copied");
		} catch {
			toast.error("This browser did not let the app copy. Select the words.");
		}
	};

	return (
		<div className="flex flex-col gap-5">
			<div className="flex flex-col gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<TextStatus text={text} />
					<span className="text-meta text-muted-foreground">
						{CHANNEL[text.channel]}, written by{" "}
						{text.writtenBy === "person" ? "you" : "your assistant"}
					</span>
				</div>
				{text.question ? (
					<p className="whitespace-pre-wrap border-border border-l-2 pl-3 text-body text-muted-foreground">
						{text.question}
					</p>
				) : null}
			</div>

			{text.checks.length ? (
				<Alert variant="caution" aria-label="What the checks found">
					<ul className="flex flex-col gap-2">
						{text.checks.map((c, i) => (
							<li key={i}>
								{c.says}
								{c.words && !c.says.includes(c.words) ? (
									<span className="block text-foreground/80">“{c.words}”</span>
								) : null}
							</li>
						))}
					</ul>
				</Alert>
			) : (
				<p className="text-pretty text-meta text-muted-foreground">
					The checks found no slip.{" "}
					{text.claims.length
						? "Whether it is true is yours to say."
						: "No fact is listed for it: whether it is true is yours to say."}
				</p>
			)}

			<div className="flex flex-col gap-3">
				{changed && !editing ? (
					<Segmented
						label="What to show"
						value={view}
						onChange={setView}
						options={[
							{ value: "words", label: sent ? "What you sent" : "Your words" },
							{ value: "changes", label: "What you changed" },
						]}
					/>
				) : null}
				{editing ? (
					<FormField
						htmlFor={`${id}-words`}
						label={sent ? "What you really sent" : "Your words"}
						aside={
							<Count length={length} max={text.maxChars} number={number} />
						}
					>
						<TextareaBase
							id={`${id}-words`}
							data-autofocus
							value={typed}
							onChange={(e) => setTyped(e.target.value)}
							className={areaClass}
						/>
					</FormField>
				) : (
					<>
						{changed && view === "changes" ? (
							<Changes before={text.draft} after={words} />
						) : (
							<Words>{words}</Words>
						)}
						<Count length={length} max={text.maxChars} number={number} />
					</>
				)}
				{editing ? (
					<div className="flex flex-wrap gap-2">
						<Button
							size="lg"
							className="px-4"
							disabled={busy || !typed.trim() || typed === words}
							onClick={() => void saveWords()}
						>
							Keep these words
						</Button>
						<Button size="lg" variant="ghost" onClick={() => forget()}>
							Cancel
						</Button>
					</div>
				) : (
					<div className="flex flex-wrap gap-2">
						{text.status === "draft" ? (
							<Button
								size="lg"
								className="px-4"
								disabled={busy || over}
								onClick={() =>
									void run(() => agree({ data: { id: text.id, words } }), {
										success: "Agreed. Nothing has left yet.",
										undo: () => simply("disagree", text.id),
										undone: "Your yes is taken back",
									})
								}
							>
								I agree to these words
							</Button>
						) : null}
						{text.status === "agreed" && onSent ? (
							<Button size="lg" className="px-4" onClick={onSent}>
								I sent it
							</Button>
						) : null}
						<Button size="lg" variant="outline" onClick={() => void copy()}>
							<CopyIcon data-icon="inline-start" />
							Copy
						</Button>
						<Button size="lg" variant="outline" onClick={() => setTyped(words)}>
							<PencilIcon data-icon="inline-start" />
							{sent ? "Correct" : "Change"}
						</Button>
						{text.status === "agreed" ? (
							<Button
								size="lg"
								variant="ghost"
								disabled={busy}
								onClick={() =>
									void run(() => simply("disagree", text.id), {
										success: "Your yes is taken back",
										undo: () => agree({ data: { id: text.id, words } }),
										undone: "Agreed",
									})
								}
							>
								Take my yes back
							</Button>
						) : null}
					</div>
				)}
			</div>

			{text.claims.length ? (
				<Part title="What it says of you">
					<ul className="-mt-1 flex flex-col divide-y divide-border">
						{text.claims.map((c) => (
							<ClaimRow key={c.id} claim={c} facts={facts} />
						))}
					</ul>
				</Part>
			) : null}

			<Part
				title="Your marks"
				action={
					text.marks.length && !marking ? (
						<Button variant="quiet" size="sm" onClick={() => setMarking(true)}>
							Mark again
						</Button>
					) : undefined
				}
			>
				{marking || (sent && !text.marks.length) ? (
					<MarkForm textId={text.id} onDone={() => setMarking(false)} />
				) : text.marks.length ? null : (
					<div className="flex flex-wrap items-center justify-between gap-2">
						<p className="text-meta text-muted-foreground">
							None yet. They teach the next text.
						</p>
						<Button
							variant="outline"
							size="sm"
							onClick={() => setMarking(true)}
						>
							Mark it
						</Button>
					</div>
				)}
				{text.marks.length ? (
					<ul className="flex flex-col gap-2">
						{text.marks.map((m) => (
							<MarkGiven key={m.id} mark={m} />
						))}
					</ul>
				) : null}
			</Part>

			{sent ? null : (
				<Button
					variant="ghost"
					size="sm"
					className="self-start text-muted-foreground"
					data-agent-confirm="Removes this text"
					disabled={busy}
					onClick={() =>
						void run(() => simply("removeText", text.id), {
							success: "Text removed",
							undo: () => simply("restoreText", text.id),
							undone: "Text back",
						}).then((done) => done && onRemoved?.())
					}
				>
					Remove this text
				</Button>
			)}
		</div>
	);
}

/** "312 of 320 characters". */
function Count({
	length,
	max,
	number,
}: {
	length: number;
	max: number | null;
	number: (n: number) => string;
}) {
	const over = max !== null && length > max;
	return (
		<span
			className={cn(
				"amount text-caption",
				over ? "text-negative" : "text-muted-foreground",
			)}
		>
			{number(length)}
			{max === null ? "" : ` of ${number(max)}`} characters
		</span>
	);
}
