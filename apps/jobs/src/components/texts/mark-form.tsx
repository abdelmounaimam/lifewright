// The marks they give a text: six questions from 1 to 5, any of them left empty, a comment, and the text
// as they would have written it. The assistant reads all of it before the next one.

import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { areaClass, FormField } from "@lifewright/ui/form";
import { TextareaBase } from "@lifewright/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@lifewright/ui/toggle-group";
import { useId } from "react";

import { AXES, type Axis, type Mark } from "#/jobs/contract";
import { AXIS } from "#/jobs/words";
import { useKept } from "#/lib/kept";
import { useFormat } from "#/lib/use-format";
import { markText, simply } from "#/server/api.functions";

import { Words } from "../bits";

const SCALE = ["1", "2", "3", "4", "5"] as const;
type Draft = {
	marks: Partial<Record<Axis, string | null>>;
	comment: string;
	rewrite: string;
};
const EMPTY: Draft = { marks: {}, comment: "", rewrite: "" };

export function MarkForm({
	textId,
	onDone,
}: {
	textId: string;
	onDone?: () => void;
}) {
	const id = useId();
	const { run, busy } = useWrite();
	const [draft, setDraft, forget] = useKept(`mark:${textId}`, EMPTY);
	const said =
		draft.comment.trim() !== "" ||
		draft.rewrite.trim() !== "" ||
		AXES.some((a) => draft.marks[a]);
	const save = async () => {
		const done = await run(
			() =>
				markText({
					data: {
						textId,
						...Object.fromEntries(
							AXES.map((a) => [
								a,
								draft.marks[a] ? Number(draft.marks[a]) : null,
							]),
						),
						comment: draft.comment,
						rewrite: draft.rewrite,
					},
				}),
			{
				success: "Marked. It is read before the next text.",
				undo: (m) => simply("removeMark", m.id),
				undone: "Mark taken back",
			},
		);
		if (!done) return;
		forget();
		onDone?.();
	};
	return (
		<form
			className="flex flex-col gap-4"
			onSubmit={(e) => {
				e.preventDefault();
				if (said && !busy) void save();
			}}
		>
			<ul className="flex flex-col gap-3">
				{AXES.map((a) => (
					<li key={a} className="flex items-center justify-between gap-3">
						<span className="flex min-w-0 flex-col">
							<span className="text-body">{AXIS[a].label}</span>
							<span className="text-pretty text-caption text-muted-foreground">
								{AXIS[a].asks}
							</span>
						</span>
						<ToggleGroup
							label={AXIS[a].label}
							value={draft.marks[a] ?? null}
							onChange={(v) =>
								setDraft({ ...draft, marks: { ...draft.marks, [a]: v } })
							}
							className="shrink-0"
						>
							{SCALE.map((n) => (
								<ToggleGroupItem
									key={n}
									value={n}
									aria-label={`${AXIS[a].label}, ${n} of 5`}
									className="px-0"
								>
									{n}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
					</li>
				))}
			</ul>
			<FormField
				htmlFor={`${id}-comment`}
				label="What you would change, and why"
			>
				<TextareaBase
					id={`${id}-comment`}
					value={draft.comment}
					onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
					className={areaClass}
				/>
			</FormField>
			<FormField
				htmlFor={`${id}-rewrite`}
				label="Your version, if you have one"
				hint="The best lesson there is: your own words."
			>
				<TextareaBase
					id={`${id}-rewrite`}
					value={draft.rewrite}
					onChange={(e) => setDraft({ ...draft, rewrite: e.target.value })}
					className={areaClass}
				/>
			</FormField>
			<Button
				type="submit"
				size="lg"
				className="self-start px-4"
				disabled={!said || busy}
			>
				Save the marks
			</Button>
		</form>
	);
}

/** One mark they gave, as they gave it. */
export function MarkGiven({ mark }: { mark: Mark }) {
	const { day } = useFormat();
	const { run, busy } = useWrite();
	const given = AXES.filter((a) => mark[a] !== null);
	return (
		<li className="flex flex-col gap-2 rounded-xl bg-muted/60 p-3">
			<div className="flex items-center justify-between gap-3">
				<span className="text-caption text-muted-foreground">
					{day(mark.day)}
				</span>
				<Button
					variant="ghost"
					size="sm"
					disabled={busy}
					aria-label={`Remove the marks of ${day(mark.day)}`}
					data-agent-confirm="Removes these marks"
					className="-my-1 text-muted-foreground"
					onClick={() =>
						void run(() => simply("removeMark", mark.id), {
							success: "Mark removed",
							undo: () => simply("restoreMark", mark.id),
							undone: "Mark back",
						})
					}
				>
					Remove
				</Button>
			</div>
			{given.length ? (
				<dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
					{given.map((a) => (
						<div key={a} className="flex items-baseline justify-between gap-2">
							<dt className="truncate text-meta text-muted-foreground">
								{AXIS[a].label}
							</dt>
							<dd className="amount font-medium text-meta">{mark[a]} of 5</dd>
						</div>
					))}
				</dl>
			) : null}
			{mark.comment ? <Words>{mark.comment}</Words> : null}
			{mark.rewrite ? (
				<div className="flex flex-col gap-1">
					<span className="text-caption text-muted-foreground">
						Your version
					</span>
					<Words>{mark.rewrite}</Words>
				</div>
			) : null}
		</li>
	);
}
