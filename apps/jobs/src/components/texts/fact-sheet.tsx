// A fact of theirs in one line, or a story told in full, with where it can be seen. A text rests on it
// only once they said themselves that it is true.

import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import {
	areaClass,
	fieldClass,
	FormField,
	HiddenSubmit,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import {
	ResponsiveSheet,
	SheetActions,
	SheetFoot,
	useUnsaved,
} from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { SwitchControl } from "@lifewright/ui/switch";
import { TextareaBase } from "@lifewright/ui/textarea";
import { useId, useState } from "react";

import type { Fact } from "#/jobs/contract";
import { saveFact, simply } from "#/server/api.functions";

export function FactSheet({
	fact,
	open,
	onOpenChange,
}: {
	/** null: a new one */
	fact: Fact | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={fact ? "What is true" : "Something true of you"}
			description={
				fact
					? undefined
					: "Your texts may say it, and the assistant uses nothing else."
			}
		>
			<FactForm
				key={fact?.id ?? "new"}
				fact={fact}
				onDone={() => onOpenChange(false)}
			/>
		</ResponsiveSheet>
	);
}

const startOf = (f: Fact | null) => ({
	kind: f?.kind ?? ("fact" as Fact["kind"]),
	title: f?.title ?? "",
	body: f?.body ?? "",
	proof: f?.proof ?? "",
	confirmed: f?.confirmed ?? true,
});

function FactForm({ fact, onDone }: { fact: Fact | null; onDone: () => void }) {
	const id = useId();
	const { run, busy } = useWrite();
	const { formRef, errors, check, clear } = useFieldErrors<"title">();
	const start = startOf(fact);
	const [form, setForm] = useState(start);
	const dirty = JSON.stringify(form) !== JSON.stringify(start);
	useUnsaved(dirty);
	const story = form.kind === "story";

	const save = async () => {
		if (
			!check({
				title: !form.title.trim() && "Say it in one line, with its figure.",
			})
		)
			return;
		const done = await run(
			() =>
				saveFact({
					data: {
						...form,
						id: fact?.id,
						body: story ? form.body : (fact?.body ?? ""),
					},
				}),
			{
				success: fact ? "Changed" : "Kept",
				undo: ({ id }) =>
					fact
						? saveFact({ data: { ...startOf(fact), id } })
						: simply("removeFact", id),
			},
		);
		if (done) onDone();
	};
	const remove = async (id: string) => {
		const done = await run(() => simply("removeFact", id), {
			success: "Removed. The texts that said it rest on nothing now.",
			undo: () => simply("restoreFact", id),
			undone: "It is back",
		});
		if (done) onDone();
	};

	return (
		<form
			ref={formRef}
			className="flex flex-col gap-4"
			onSubmit={(e) => {
				e.preventDefault();
				void save();
			}}
		>
			<Segmented
				label="A fact or a story"
				value={form.kind}
				onChange={(kind) => setForm({ ...form, kind })}
				options={[
					{ value: "fact", label: "A fact" },
					{ value: "story", label: "A story" },
				]}
			/>
			<FormField
				htmlFor={`${id}-title`}
				label={story ? "Its name" : "What is true"}
				error={errors.title}
			>
				<InputBase
					id={`${id}-title`}
					value={form.title}
					placeholder={
						story
							? "The launch that slipped"
							: "Orders went from six screens to two"
					}
					onChange={(e) => {
						setForm({ ...form, title: e.target.value });
						clear("title");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-title`, errors.title)}
				/>
			</FormField>
			{story ? (
				<FormField
					htmlFor={`${id}-body`}
					label="What happened"
					hint="As you would tell it: what was wrong, what you did, what came of it."
				>
					<TextareaBase
						id={`${id}-body`}
						value={form.body}
						onChange={(e) => setForm({ ...form, body: e.target.value })}
						className={areaClass}
					/>
				</FormField>
			) : null}
			<FormField
				htmlFor={`${id}-proof`}
				label="Where it can be seen"
				hint="A document, a page, someone who was there. It may stay empty."
			>
				<InputBase
					id={`${id}-proof`}
					value={form.proof}
					onChange={(e) => setForm({ ...form, proof: e.target.value })}
					className={fieldClass}
				/>
			</FormField>
			<label
				htmlFor={`${id}-confirmed`}
				className="flex min-h-11 items-center justify-between gap-3"
			>
				<span className="flex flex-col">
					<span className="text-body">I confirm that it is true</span>
					<span className="text-meta text-muted-foreground">
						Without it, each text that says it is flagged.
					</span>
				</span>
				<SwitchControl
					id={`${id}-confirmed`}
					checked={form.confirmed}
					onCheckedChange={(confirmed) => setForm({ ...form, confirmed })}
				/>
			</label>
			<HiddenSubmit />
			<SheetFoot>
				<SheetActions
					secondary={
						fact ? (
							<Button
								size="lg"
								variant="destructive"
								data-agent-confirm="Removes this fact"
								disabled={busy}
								onClick={() => void remove(fact.id)}
								className="px-4"
							>
								Remove
							</Button>
						) : undefined
					}
					primary={
						<Button
							size="lg"
							disabled={busy || (fact !== null && !dirty)}
							onClick={() => void save()}
						>
							{fact ? "Save" : "Keep it"}
						</Button>
					}
				/>
			</SheetFoot>
		</form>
	);
}
