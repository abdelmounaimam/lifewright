// What happened, on which day. Two taps when it is today; what proves it is asked only for a sending, and
// what they expect now can be written at the same time.

import { dayIn } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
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
import { SwitchControl } from "@lifewright/ui/switch";
import { TextareaBase } from "@lifewright/ui/textarea";
import { useId, useState } from "react";

import type { ApplicationDetail, StepKind } from "#/jobs/contract";
import { CHANNEL, PROOFS, STEP } from "#/jobs/words";
import { addStep, setWaiting, simply } from "#/server/api.functions";

import { Suggestions } from "../form";

/** The steps that may leave them something to do. */
const EXPECTS: readonly StepKind[] = ["answered", "interview", "offer"];

export function StepForm({
	application,
	kind,
	onDone,
}: {
	application: ApplicationDetail;
	kind: StepKind;
	onDone: () => void;
}) {
	const id = useId();
	const today = dayIn(useViewer().timeZone);
	const { run, busy } = useWrite();
	const { formRef, errors, check, clear } = useFieldErrors<"day" | "proof">();
	const unsent = application.texts.filter((t) => t.status !== "sent");
	const start = {
		day: today,
		proof: "",
		note: "",
		what: "",
		until: "",
		// a text they said yes to left with it, unless they say otherwise
		texts: unsent.filter((t) => t.status === "agreed").map((t) => t.id),
	};
	const [form, setForm] = useState(start);
	useUnsaved(JSON.stringify(form) !== JSON.stringify(start));
	const sending = kind === "sent";
	const expects = EXPECTS.includes(kind);

	const save = async () => {
		if (
			!check({
				day: form.day
					? kind !== "interview" &&
						form.day > today &&
						"This day is still to come."
					: "Pick the day.",
				proof:
					sending &&
					!form.proof.trim() &&
					"Say how you know: a page that closed is not a proof.",
			})
		)
			return;
		const { waitingFor, waitingUntil } = application;
		const done = await run(
			async () => {
				const step = await addStep({
					data: {
						applicationId: application.id,
						step: {
							kind,
							day: form.day,
							proof: sending ? form.proof : null,
							note: form.note,
						},
						...(sending ? { texts: form.texts } : {}),
					},
				});
				if (form.what.trim())
					await setWaiting({
						data: {
							id: application.id,
							what: form.what,
							until: form.until || null,
						},
					});
				return step;
			},
			{
				success: sending
					? "Sent, and kept with its proof"
					: `${STEP[kind]}, kept`,
				undo: async (step) => {
					await simply("removeStep", step.id);
					if (form.what.trim())
						await setWaiting({
							data: {
								id: application.id,
								what: waitingFor,
								until: waitingUntil,
							},
						});
				},
			},
		);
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
			<FormField htmlFor={`${id}-day`} label="On" error={errors.day}>
				<InputBase
					id={`${id}-day`}
					type="date"
					value={form.day}
					onChange={(e) => {
						setForm({ ...form, day: e.target.value });
						clear("day");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-day`, errors.day)}
				/>
			</FormField>
			{sending ? (
				<FormField
					htmlFor={`${id}-proof`}
					label="How you know that it left"
					error={errors.proof}
				>
					<Suggestions
						label="Usual proofs"
						words={PROOFS}
						value={form.proof}
						onPick={(proof) => {
							setForm({ ...form, proof });
							clear("proof");
						}}
					/>
					<InputBase
						id={`${id}-proof`}
						value={form.proof}
						placeholder="Or in your words"
						onChange={(e) => {
							setForm({ ...form, proof: e.target.value });
							clear("proof");
						}}
						className={fieldClass}
						{...invalidProps(`${id}-proof`, errors.proof)}
					/>
				</FormField>
			) : null}
			{sending && unsent.length ? (
				<fieldset className="flex flex-col gap-1">
					<legend className="mb-1 font-medium text-body">
						The texts that left with it
					</legend>
					{unsent.map((t) => (
						<label
							key={t.id}
							htmlFor={`${id}-${t.id}`}
							className="flex min-h-11 items-center justify-between gap-3"
						>
							<span className="flex min-w-0 flex-col">
								<span className="truncate text-body">
									{t.question ?? CHANNEL[t.channel]}
								</span>
								{t.status === "draft" ? (
									<span className="text-caption text-caution">
										You did not agree to its words yet
									</span>
								) : null}
							</span>
							<SwitchControl
								id={`${id}-${t.id}`}
								checked={form.texts.includes(t.id)}
								onCheckedChange={(on) =>
									setForm({
										...form,
										texts: on
											? [...form.texts, t.id]
											: form.texts.filter((x) => x !== t.id),
									})
								}
							/>
						</label>
					))}
				</fieldset>
			) : null}
			{expects ? (
				<>
					<FormField
						htmlFor={`${id}-what`}
						label="What they wait for from you"
						hint="It then comes first in Today. Leave it empty when nothing is asked."
					>
						<InputBase
							id={`${id}-what`}
							value={form.what}
							placeholder="Two dates for a call"
							onChange={(e) => setForm({ ...form, what: e.target.value })}
							className={fieldClass}
						/>
					</FormField>
					{form.what.trim() ? (
						<FormField htmlFor={`${id}-until`} label="Until">
							<InputBase
								id={`${id}-until`}
								type="date"
								value={form.until}
								onChange={(e) => setForm({ ...form, until: e.target.value })}
								className={fieldClass}
							/>
						</FormField>
					) : null}
				</>
			) : null}
			<FormField htmlFor={`${id}-note`} label="A note">
				<TextareaBase
					id={`${id}-note`}
					value={form.note}
					onChange={(e) => setForm({ ...form, note: e.target.value })}
					className={areaClass}
				/>
			</FormField>
			<HiddenSubmit />
			<SheetFoot>
				<SheetActions
					primary={
						<Button size="lg" disabled={busy} onClick={() => void save()}>
							Save
						</Button>
					}
				/>
			</SheetFoot>
		</form>
	);
}

/** What the company expects from them, and until when. */
export function WaitingForm({
	application,
	onDone,
}: {
	application: ApplicationDetail;
	onDone: () => void;
}) {
	const id = useId();
	const { run, busy } = useWrite();
	const start = {
		what: application.waitingFor ?? "",
		until: application.waitingUntil ?? "",
	};
	const { formRef, errors, check, clear } = useFieldErrors<"what">();
	const [form, setForm] = useState(start);
	const dirty = JSON.stringify(form) !== JSON.stringify(start);
	useUnsaved(dirty);
	const save = async () => {
		if (!check({ what: !form.what.trim() && "Say what they wait for." }))
			return;
		const done = await run(
			() =>
				setWaiting({
					data: {
						id: application.id,
						what: form.what,
						until: form.until || null,
					},
				}),
			{
				success: "It comes first in Today",
				undo: (was) => setWaiting({ data: was }),
			},
		);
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
			<FormField
				htmlFor={`${id}-what`}
				label="What they wait for from you"
				error={errors.what}
			>
				<InputBase
					id={`${id}-what`}
					value={form.what}
					placeholder="Two dates for a call"
					onChange={(e) => {
						setForm({ ...form, what: e.target.value });
						clear("what");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-what`, errors.what)}
				/>
			</FormField>
			<FormField
				htmlFor={`${id}-until`}
				label="Until"
				hint="Leave it empty when they gave no day."
			>
				<InputBase
					id={`${id}-until`}
					type="date"
					value={form.until}
					onChange={(e) => setForm({ ...form, until: e.target.value })}
					className={fieldClass}
				/>
			</FormField>
			<HiddenSubmit />
			<SheetFoot>
				<SheetActions
					primary={
						<Button
							size="lg"
							disabled={busy || !dirty}
							onClick={() => void save()}
						>
							Save
						</Button>
					}
				/>
			</SheetFoot>
		</form>
	);
}
