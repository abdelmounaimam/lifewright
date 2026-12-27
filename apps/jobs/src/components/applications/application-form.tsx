// An application to add or to correct. A company they applied to before is said while its name is typed,
// before the second one is written.

import { dayIn } from "@lifewright/app/dates";
import { parseNumber } from "@lifewright/app/numbers";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { Alert } from "@lifewright/ui/alert";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogActions,
	AlertDialogButton,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@lifewright/ui/alert-dialog";
import { Button } from "@lifewright/ui/button";
import { Disclosure } from "@lifewright/ui/disclosure";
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
import { useEffect, useId, useState } from "react";

import type {
	Already,
	ApplicationDetail,
	Before,
	Pay,
	Per,
} from "#/jobs/contract";
import { nameKey } from "#/jobs/engine/names";
import { PROOFS, quietSays, SOURCES, stateOf } from "#/jobs/words";
import { useFormat } from "#/lib/use-format";
import {
	addApplication,
	changeApplication,
	getBefore,
	simply,
} from "#/server/api.functions";

import { Suggestions } from "../form";

const NOTHING: Before = { already: [], quiet: null };

/** What there is to say before writing to the company whose name is being typed. Nothing until the answer is
 * about this very name: a yes to one company never counts for another. */
export function useBefore(company: string, skip = false): Before {
	const [found, setFound] = useState<Before & { name: string }>();
	const name = company.trim();
	useEffect(() => {
		if (skip || name.length < 2) return;
		let live = true;
		// once they stopped typing
		const timer = setTimeout(() => {
			getBefore({ data: { company: name } }).then(
				(before) => live && setFound({ ...before, name }),
				// without a connection nothing is saved either: the service says it again then
				() => {},
			);
		}, 250);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [name, skip]);
	return !skip && found?.name === name ? found : NOTHING;
}

/** "Northwind France may be Northwind, which must not learn that you are looking." */
export const QuietNotice = ({
	company,
	quiet,
}: {
	company: string;
	quiet: string | null;
}) =>
	quiet ? <Alert variant="caution">{quietSays(company, quiet)}</Alert> : null;

/** Asks by name before an application to a company that may be one that must not know. */
export function QuietQuestion({
	company,
	quiet,
	open,
	onOpenChange,
	action,
	onYes,
}: {
	company: string;
	quiet: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** what they say yes to: "Apply all the same" */
	action: string;
	onYes: () => void;
}) {
	return (
		<AlertDialog open={open} onOpenChange={onOpenChange}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>May {company} learn of it?</AlertDialogTitle>
					<AlertDialogDescription>
						{quietSays(company, quiet)}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogActions>
					<AlertDialogButton
						variant="destructive"
						data-agent-confirm={`Goes on with ${company}, which may be ${quiet}`}
						onClick={() => {
							onOpenChange(false);
							onYes();
						}}
					>
						{action}
					</AlertDialogButton>
					<AlertDialogAction>No, leave it</AlertDialogAction>
				</AlertDialogActions>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** "You already applied to Northwind Studio: Senior Product Designer, 7 Dec, Talking." */
export function AlreadyNotice({ already }: { already: readonly Already[] }) {
	const { shortDay } = useFormat();
	const [first, ...more] = already;
	if (!first) return null;
	return (
		<Alert variant="caution">
			{first.sameOffer
				? "You already applied for this very job"
				: `You already have an application at ${first.company}`}
			: {first.title}, {shortDay(first.day)},{" "}
			{stateOf(first.standing).toLowerCase()}
			{more.length ? `, and ${more.length} more` : ""}. One company usually
			reads one application.
		</Alert>
	);
}

type Form = TypedPay & {
	company: string;
	title: string;
	url: string;
	source: string;
	place: string;
	note: string;
};
const urlOf = (text: string) => {
	const t = text.trim();
	return !t || /^https?:\/\//i.test(t) ? t : `https://${t}`;
};

/** What is typed of a pay, as it is typed. */
export type TypedPay = {
	min: string;
	max: string;
	per: Per | "year";
	hours: string;
};
export const typedPay = (pay?: Pay | null): TypedPay => ({
	min: pay?.min?.toString() ?? "",
	max: pay?.max?.toString() ?? "",
	per: pay?.per ?? "year",
	hours: pay?.hours?.toString() ?? "",
});

/** What was typed for the pay, or why it cannot be read. */
export function payOf(
	{ min, max, per, hours }: TypedPay,
	currency: string,
): { pay: Pay | null } | { wrong: string } {
	const read = (text: string) =>
		text.trim() ? (parseNumber(text, { decimals: 2 }) ?? Number.NaN) : null;
	const from = read(min);
	const to = read(max);
	const week = per === "hour" ? read(hours) : null;
	if (Number.isNaN(from) || Number.isNaN(to))
		return {
			wrong: `Type an amount, like ${per === "hour" ? "27.50" : "45000"}.`,
		};
	if (from === null && to === null) return { pay: null };
	if (from !== null && to !== null && from > to)
		return { wrong: "The first amount is the smaller one." };
	if (week !== null && !(week >= 1 && week <= 100))
		return { wrong: "Type the hours of a week, like 37.5." };
	return {
		pay: {
			min: from,
			max: to,
			currency,
			...(per !== "year" && { per }),
			...(week !== null && { hours: week }),
		},
	};
}

const PER_CHOICES = [
	{ value: "year", label: "Year" },
	{ value: "month", label: "Month" },
	{ value: "week", label: "Week" },
	{ value: "day", label: "Day" },
	{ value: "hour", label: "Hour" },
] as const;

export function PayFields({
	id,
	typed: { min, max, per, hours },
	currency,
	error,
	onChange,
}: {
	id: string;
	typed: TypedPay;
	currency: string;
	error?: string;
	onChange: (pay: Partial<TypedPay>) => void;
}) {
	return (
		<FormField
			htmlFor={`${id}-min`}
			label={`Pay before tax, in ${currency}`}
			hint="As they write it."
			error={error}
		>
			<div className="flex flex-col gap-3">
				<Segmented
					label="The pay is for"
					options={PER_CHOICES}
					value={per}
					onChange={(value) => onChange({ per: value })}
					size="sm"
				/>
				<div className="grid grid-cols-2 gap-3">
					<InputBase
						id={`${id}-min`}
						inputMode="decimal"
						autoComplete="off"
						placeholder="From"
						value={min}
						onChange={(e) => onChange({ min: e.target.value })}
						className={fieldClass}
						{...invalidProps(`${id}-min`, error)}
					/>
					<InputBase
						aria-label="Up to"
						inputMode="decimal"
						autoComplete="off"
						placeholder="Up to"
						value={max}
						onChange={(e) => onChange({ max: e.target.value })}
						className={fieldClass}
					/>
				</div>
				{per === "hour" ? (
					<InputBase
						aria-label="Hours a week"
						inputMode="decimal"
						autoComplete="off"
						placeholder="Hours a week, if they write them"
						value={hours}
						onChange={(e) => onChange({ hours: e.target.value })}
						className={fieldClass}
					/>
				) : null}
			</div>
		</FormField>
	);
}

export function ApplicationForm({
	application,
	onDone,
}: {
	/** left out: a new one */
	application?: ApplicationDetail;
	onDone: (id: string) => void;
}) {
	const id = useId();
	const viewer = useViewer();
	const today = dayIn(viewer.timeZone);
	const currency = application?.pay?.currency ?? viewer.currency;
	const { run, busy } = useWrite();
	const { formRef, errors, check, clear } = useFieldErrors<
		"company" | "title" | "url" | "pay" | "proof"
	>();
	const a = application;
	const start: Form = {
		company: a?.company ?? "",
		title: a?.title ?? "",
		url: a?.url ?? "",
		source: a?.source ?? "",
		place: a?.place ?? "",
		...typedPay(a?.pay),
		note: a?.note ?? "",
	};
	const [form, setForm] = useState(start);
	const [sent, setSent] = useState<"no" | "yes">("no");
	const [day, setDay] = useState(today);
	const [proof, setProof] = useState("");
	const dirty =
		JSON.stringify(form) !== JSON.stringify(start) || sent === "yes";
	useUnsaved(dirty);
	const { already, quiet } = useBefore(
		form.company,
		// corrected, the name of the same company asks nothing
		a !== undefined && nameKey(form.company) === nameKey(a.company),
	);
	const [asking, setAsking] = useState(false);
	const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }));

	const save = async (quietToo = false) => {
		const pay = payOf(form, currency);
		const url = urlOf(form.url);
		if (
			!check({
				company: !form.company.trim() && "Say which company.",
				title: !form.title.trim() && "Say which job, as they call it.",
				url: url !== "" && !URL.canParse(url) && "This is not a link.",
				pay: "wrong" in pay && pay.wrong,
				proof:
					!a &&
					sent === "yes" &&
					!proof.trim() &&
					"Say how you know: a page that closed is not a proof.",
			}) ||
			"wrong" in pay
		)
			return;
		if (quiet && !quietToo) return setAsking(true);
		const { company, title, source, place, note } = form;
		const fields = { company, title, url, source, place, note, ...pay };
		const done = a
			? await run(
					() => changeApplication({ data: { id: a.id, ...fields, quietToo } }),
					{
						success: "Changed",
						undo: (was) => changeApplication({ data: was }),
					},
				)
			: await run(
					() =>
						addApplication({
							data: {
								...fields,
								again: already.length > 0,
								quietToo,
								steps: sent === "yes" ? [{ kind: "sent", day, proof }] : [],
							},
						}),
					{
						success: "Application added",
						undo: (added) => simply("removeApplication", added.id),
						undone: "Application taken back",
					},
				);
		if (done) onDone(done.id);
	};

	const more = (
		<div className="flex flex-col gap-4">
			<FormField htmlFor={`${id}-place`} label="Where">
				<InputBase
					id={`${id}-place`}
					value={form.place}
					onChange={(e) => set({ place: e.target.value })}
					className={fieldClass}
				/>
			</FormField>
			<PayFields
				id={id}
				typed={form}
				currency={currency}
				error={errors.pay}
				onChange={(pay) => {
					set(pay);
					clear("pay");
				}}
			/>
			<FormField htmlFor={`${id}-note`} label="A note">
				<TextareaBase
					id={`${id}-note`}
					value={form.note}
					onChange={(e) => set({ note: e.target.value })}
					className={areaClass}
				/>
			</FormField>
		</div>
	);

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
				htmlFor={`${id}-company`}
				label="Company"
				error={errors.company}
			>
				<InputBase
					id={`${id}-company`}
					value={form.company}
					autoComplete="off"
					data-autofocus={a ? undefined : true}
					onChange={(e) => {
						set({ company: e.target.value });
						clear("company");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-company`, errors.company)}
				/>
			</FormField>
			<QuietNotice company={form.company.trim()} quiet={quiet} />
			{a ? null : <AlreadyNotice already={already} />}
			<FormField htmlFor={`${id}-title`} label="Job" error={errors.title}>
				<InputBase
					id={`${id}-title`}
					value={form.title}
					onChange={(e) => {
						set({ title: e.target.value });
						clear("title");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-title`, errors.title)}
				/>
			</FormField>
			<FormField htmlFor={`${id}-source`} label="Where you found it">
				<Suggestions
					label="Usual sources"
					words={SOURCES}
					value={form.source}
					onPick={(source) => set({ source })}
				/>
				<InputBase
					id={`${id}-source`}
					value={form.source}
					placeholder="Or in your words"
					onChange={(e) => set({ source: e.target.value })}
					className={fieldClass}
				/>
			</FormField>
			<FormField htmlFor={`${id}-url`} label="Its link" error={errors.url}>
				<InputBase
					id={`${id}-url`}
					inputMode="url"
					autoComplete="off"
					value={form.url}
					onChange={(e) => {
						set({ url: e.target.value });
						clear("url");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-url`, errors.url)}
				/>
			</FormField>
			{a ? null : (
				<>
					<Segmented
						label="Was it sent?"
						value={sent}
						onChange={setSent}
						options={[
							{ value: "no", label: "Not sent yet" },
							{ value: "yes", label: "Sent" },
						]}
					/>
					{sent === "yes" ? (
						<>
							<FormField htmlFor={`${id}-day`} label="On">
								<InputBase
									id={`${id}-day`}
									type="date"
									value={day}
									onChange={(e) => setDay(e.target.value || today)}
									className={fieldClass}
								/>
							</FormField>
							<FormField
								htmlFor={`${id}-proof`}
								label="How you know that it left"
								error={errors.proof}
							>
								<Suggestions
									label="Usual proofs"
									words={PROOFS}
									value={proof}
									onPick={(p) => {
										setProof(p);
										clear("proof");
									}}
								/>
								<InputBase
									id={`${id}-proof`}
									value={proof}
									placeholder="Or in your words"
									onChange={(e) => {
										setProof(e.target.value);
										clear("proof");
									}}
									className={fieldClass}
									{...invalidProps(`${id}-proof`, errors.proof)}
								/>
							</FormField>
						</>
					) : null}
				</>
			)}
			{a ? more : <Disclosure label="Place, pay, note">{more}</Disclosure>}
			<HiddenSubmit />
			<SheetFoot>
				<SheetActions
					primary={
						<Button
							size="lg"
							disabled={busy || (a !== undefined && !dirty)}
							onClick={() => void save()}
						>
							{a
								? "Save"
								: already.length && !quiet
									? "Add it all the same"
									: "Add"}
						</Button>
					}
				/>
			</SheetFoot>
			{quiet ? (
				<QuietQuestion
					company={form.company.trim()}
					quiet={quiet}
					open={asking}
					onOpenChange={setAsking}
					action={a ? "Save all the same" : "Add all the same"}
					onYes={() => void save(true)}
				/>
			) : null}
		</form>
	);
}
