// One small form, described by a list of fields: every sheet of the app that is typed in uses it. A
// field left empty is "not known"; only what changed is sent.

import { useViewer } from "@lifewright/app/screen";
import {
	areaClass,
	fieldClass,
	FormField,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { NumberInput } from "@lifewright/ui/number-input";
import { Segmented } from "@lifewright/ui/segmented";
import { TextareaBase } from "@lifewright/ui/textarea";
import { useId, useState } from "react";

import { inSquareFeet, signOf } from "#/housing/text";
import { fromText, type Kind, otherCurrency, toText } from "#/lib/typed";

export type FieldSpec = {
	key: string;
	label: string;
	kind: Kind;
	/** of a "choice", the first one is what an empty field means when it has no value */
	options?: readonly { value: string; label: string }[];
	hint?: string;
	placeholder?: string;
	/** half a row, beside the next one */
	half?: boolean;
	required?: boolean;
	/** needed as soon as one of these is filled: an hour is nothing without its day */
	neededBy?: readonly string[];
	/** only there while another field has this value */
	only?: { key: string; is: string };
	/** where the caret lands as the sheet opens on a phone */
	focus?: boolean;
};

const YES_NO = [
	{ value: "", label: "Not said" },
	{ value: "yes", label: "Yes" },
	{ value: "no", label: "No" },
];
const WRONG: Partial<Record<Kind, string>> = {
	url: "A web address starts with https://",
};

export function useFields(
	all: readonly FieldSpec[],
	had: Readonly<Record<string, unknown>> = {},
) {
	const viewer = useViewer();
	const feet = inSquareFeet(viewer.locale);
	const sign = signOf(viewer);
	const first = (s: FieldSpec) => toText(had[s.key], s.kind, feet);
	const [typed, setTyped] = useState<Record<string, string>>({});
	const {
		formRef: box,
		errors: wrong,
		check,
		clear,
		reset,
	} = useFieldErrors<string, HTMLDivElement>();
	const text = (s: FieldSpec) => typed[s.key] ?? first(s);
	const chosen = (key: string) => {
		const s = all.find((s) => s.key === key);
		return s && (text(s) || s.options?.[0]?.value);
	};
	const specs = all.filter((s) => !s.only || chosen(s.only.key) === s.only.is);
	const changed = specs.filter((s) => text(s) !== first(s));

	return {
		specs,
		box,
		wrong,
		text,
		feet,
		sign,
		dirty: changed.length > 0,
		set: (key: string, value: string) => {
			setTyped((t) => ({ ...t, [key]: value }));
			clear(key);
		},
		/** back to what is there */
		reset: () => {
			setTyped({});
			reset();
		},
		/** What changed, ready to send; null when a field cannot be read: the form says which. */
		read(): Record<string, unknown> | null {
			const errors: Record<string, string> = {};
			const out: Record<string, unknown> = {};
			for (const s of specs) {
				const value = fromText(text(s), s.kind, feet);
				const empty = value === null || value === "";
				if (s.kind === "amount" && otherCurrency(text(s), sign))
					errors[s.key] = `This is another currency. Write it in ${sign}`;
				else if (value === undefined)
					errors[s.key] = WRONG[s.kind] ?? "A number, like 850 or 12.5";
				else if (empty && (s.required || s.neededBy?.some((k) => chosen(k))))
					errors[s.key] = "This one is needed";
				else if (changed.includes(s)) out[s.key] = value;
			}
			return check(errors) ? out : null;
		},
	};
}
export type Form = ReturnType<typeof useFields>;

export function Fields({ form }: { form: Form }) {
	return (
		<div ref={form.box} className="grid grid-cols-2 gap-x-3 gap-y-4">
			{form.specs.map((s) => (
				<OneField key={s.key} form={form} spec={s} />
			))}
		</div>
	);
}

function OneField({ form, spec: s }: { form: Form; spec: FieldSpec }) {
	const id = useId();
	const error = form.wrong[s.key];
	const value = form.text(s);
	const set = (typed: string) => form.set(s.key, typed);
	const props = {
		id,
		value,
		placeholder: s.placeholder,
		"data-autofocus": s.focus || undefined,
		onChange: (e: { target: { value: string } }) => set(e.target.value),
		...invalidProps(id, error),
	};
	const options =
		s.kind === "yesno" ? YES_NO : s.kind === "choice" ? s.options : undefined;
	const unit =
		s.kind === "amount"
			? form.sign
			: s.kind === "area"
				? form.feet
					? "sq ft"
					: "m²"
				: undefined;
	return (
		<FormField
			className={s.half ? "col-span-1" : "col-span-2"}
			htmlFor={options ? undefined : id}
			label={s.label}
			error={error}
			hint={s.hint}
		>
			{options ? (
				<Segmented
					label={s.label}
					options={options}
					value={value || (options[0]?.value ?? "")}
					onChange={set}
					size={options.length > 3 ? "sm" : "md"}
				/>
			) : s.kind === "long" ? (
				<TextareaBase {...props} className={areaClass} />
			) : unit ? (
				<NumberInput
					id={id}
					value={value}
					onChange={set}
					unit={unit}
					// an empty field is not known: its unit is there, never a zero
					placeholder={unit}
					invalid={Boolean(error)}
				/>
			) : (
				<InputBase
					{...props}
					className={fieldClass}
					autoComplete="off"
					type={
						s.kind === "day"
							? "date"
							: s.kind === "time"
								? "time"
								: s.kind === "phone"
									? "tel"
									: s.kind === "email" || s.kind === "url"
										? s.kind
										: "text"
					}
					inputMode={s.kind === "number" ? "decimal" : undefined}
				/>
			)}
		</FormField>
	);
}
