// The pieces of a form in a sheet: the look of a field, a label with its line of help or its error, and
// what points at the first field to correct. `number-input` and `select-field` are drawn the same way.
//
//   const { formRef, errors, check, clear } = useFieldErrors<"name">();
//   <form ref={formRef} onSubmit={() => check({ name: !name.trim() && "Give it a name" }) && save()}>
//     <FormField htmlFor="name" label="Name" error={errors.name}>
//       <InputBase id="name" className={fieldClass} {...invalidProps("name", errors.name)} />
//     </FormField>
//     <HiddenSubmit />
//   </form>

import { useCallback, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { ButtonBase } from "./button";

const BOX =
	"w-full min-w-0 rounded-xl border border-input bg-card px-3 outline-none transition-colors placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-50 aria-invalid:border-negative dark:bg-input/30";
// 16 px under a finger (iOS zooms below it), 14 px only on a desktop with a mouse: an iPad on its side is
// as wide as a desktop and still touched
const TEXT = "text-base lg:pointer-fine:text-body";

/** A field on one line: 44 px, 40 px on a desktop with a mouse. For an InputBase. */
export const fieldClass = `h-11 lg:pointer-fine:h-10 ${BOX} ${TEXT}`;

/** A field that grows with its lines. For a TextareaBase; `min-h-*` sets how tall it starts. */
export const areaClass = `field-sizing-content min-h-24 py-2.5 leading-relaxed ${BOX} ${TEXT}`;

/** A search field: filled, no border, 36 px (44 px under a finger), with room on the left for the
 * magnifier. */
export const searchFieldClass =
	"h-9 w-full min-w-0 appearance-none rounded-xl bg-muted pr-3 pl-9 text-base outline-none transition-shadow placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/40 pointer-coarse:h-11 lg:pointer-fine:text-body [&::-webkit-search-cancel-button]:hidden";

/** The id of the error FormField shows under a control. */
export const errorId = (id: string) => `${id}-error`;

/** What a control needs while its FormField shows `error`. */
export function invalidProps(id: string, error: string | null | undefined) {
	return error
		? { "aria-invalid": true as const, "aria-describedby": errorId(id) }
		: {};
}

/** A control under its label, with a line of help or the error in its place. */
export function FormField({
	label,
	htmlFor,
	hint,
	error,
	aside,
	children,
	className,
}: {
	label: React.ReactNode;
	/** the id of the control */
	htmlFor?: string;
	hint?: React.ReactNode;
	error?: string | null;
	/** at the end of the label's line: how many characters are left */
	aside?: React.ReactNode;
	children: React.ReactNode;
	className?: string;
}) {
	const name = (
		<label htmlFor={htmlFor} className="font-medium text-body">
			{label}
		</label>
	);
	return (
		<div className={cn("flex flex-col gap-1.5", className)}>
			{aside ? (
				<div className="flex items-baseline justify-between gap-3">
					{name}
					{aside}
				</div>
			) : (
				name
			)}
			{children}
			{error ? (
				<p
					id={htmlFor ? errorId(htmlFor) : undefined}
					className="text-meta text-negative"
					role="alert"
				>
					{error}
				</p>
			) : hint ? (
				<p className="text-pretty text-meta text-muted-foreground">{hint}</p>
			) : null}
		</div>
	);
}

/**
 * One error a field. `check` shows the errors found on submit and goes to the first field that has one,
 * in the order of the page; `clear` removes the one of a field as it is edited. `formRef` goes on the
 * form, or on the box around the fields.
 */
export function useFieldErrors<
	K extends string,
	E extends HTMLElement = HTMLFormElement,
>() {
	const formRef = useRef<E>(null);
	const [errors, setErrors] = useState<Partial<Record<K, string>>>({});
	const check = useCallback(
		(found: Partial<Record<K, string | false | null | undefined>>) => {
			const wrong = Object.fromEntries(
				Object.entries(found).filter(([, said]) => said),
			) as Partial<Record<K, string>>;
			setErrors(wrong);
			if (Object.keys(wrong).length === 0) return true;
			// after the render that marks the fields
			requestAnimationFrame(() => {
				const field = formRef.current?.querySelector<HTMLElement>(
					'[aria-invalid="true"]',
				);
				if (!field) return;
				field.focus({ preventScroll: true });
				const still = window.matchMedia(
					"(prefers-reduced-motion: reduce)",
				).matches;
				field.scrollIntoView({
					block: "center",
					behavior: still ? "auto" : "smooth",
				});
			});
			return false;
		},
		[],
	);
	const clear = useCallback(
		(k: K) => setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e)),
		[],
	);
	const reset = useCallback(() => setErrors({}), []);
	return { formRef, errors, check, clear, reset };
}

/**
 * The form's own submit button, out of sight: the button that is seen is in the foot of the sheet,
 * outside the form, and without this one Enter and the phone's Done key would not submit.
 */
export function HiddenSubmit() {
	return (
		<ButtonBase
			type="submit"
			tabIndex={-1}
			aria-hidden="true"
			className="sr-only"
		>
			Submit
		</ButtonBase>
	);
}
