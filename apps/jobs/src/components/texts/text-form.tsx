// A text the person writes themselves: what is asked, how long it may be, the words. The checks run once
// it is kept.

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
	SheetActions,
	SheetFoot,
	useUnsaved,
} from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { TextareaBase } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import { useId, useState } from "react";

import { type Channel, CHANNELS } from "#/jobs/contract";
import { CHANNEL } from "#/jobs/words";
import { saveText, simply } from "#/server/api.functions";

const EMPTY = { question: "", max: "", words: "" };

export function TextForm({
	applicationId,
	onDone,
}: {
	applicationId: string;
	onDone: (textId: string) => void;
}) {
	const id = useId();
	const { run, busy } = useWrite();
	const { formRef, errors, check, clear } = useFieldErrors<"max" | "words">();
	const [channel, setChannel] = useState<Channel>("form");
	const [form, setForm] = useState(EMPTY);
	useUnsaved(Object.values(form).some((v) => v.trim() !== ""));
	const save = async () => {
		const max = form.max.trim() ? Number(form.max) : null;
		if (
			!check({
				max:
					max !== null &&
					!(Number.isInteger(max) && max > 0 && max <= 100_000) &&
					"A number of characters, like 600.",
				words: !form.words.trim() && "Write the words.",
			})
		)
			return;
		const done = await run(
			() =>
				saveText({
					data: {
						applicationId,
						channel,
						question: form.question,
						maxChars: max,
						draft: form.words,
					},
				}),
			{
				success: "Kept, not sent",
				undo: (t) => simply("removeText", t.id),
				undone: "Text taken back",
			},
		);
		if (done) onDone(done.id);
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
				label="What it is"
				value={channel}
				onChange={setChannel}
				options={CHANNELS.map((value) => ({ value, label: CHANNEL[value] }))}
			/>
			<FormField htmlFor={`${id}-question`} label="What they ask">
				<TextareaBase
					id={`${id}-question`}
					value={form.question}
					onChange={(e) => setForm({ ...form, question: e.target.value })}
					className={cn(areaClass, "min-h-11")}
				/>
			</FormField>
			<FormField
				htmlFor={`${id}-max`}
				label="Longest allowed, in characters"
				error={errors.max}
			>
				<InputBase
					id={`${id}-max`}
					inputMode="numeric"
					value={form.max}
					placeholder="No limit"
					onChange={(e) => {
						setForm({ ...form, max: e.target.value.replaceAll(/\D/g, "") });
						clear("max");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-max`, errors.max)}
				/>
			</FormField>
			<FormField
				htmlFor={`${id}-words`}
				label="Your words"
				error={errors.words}
				aside={
					<span className="amount text-caption text-muted-foreground">
						{form.words.length}
					</span>
				}
			>
				<TextareaBase
					id={`${id}-words`}
					value={form.words}
					onChange={(e) => {
						setForm({ ...form, words: e.target.value });
						clear("words");
					}}
					className={cn(areaClass, "min-h-48")}
					{...invalidProps(`${id}-words`, errors.words)}
				/>
			</FormField>
			<HiddenSubmit />
			<SheetFoot>
				<SheetActions
					primary={
						<Button size="lg" disabled={busy} onClick={() => void save()}>
							Keep it
						</Button>
					}
				/>
			</SheetFoot>
		</form>
	);
}
