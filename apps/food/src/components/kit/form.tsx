// Form controls for the sheets: the field classes, one error per field (useFieldErrors), a number
// with its unit (decimal keypad on a phone, "g" or "kcal" suffix) and a select written with <option>s.

import { InputBase } from "@lifewright/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@lifewright/ui/select";
import { cn } from "@lifewright/ui/utils";
import {
	Children,
	isValidElement,
	type ReactNode,
	useCallback,
	useRef,
	useState,
} from "react";

import { useFormat } from "#/lib/use-format";

// 44 px and 16 px text by default; 40 px and 14 px only on a desktop with a mouse (lg and a fine
// pointer): an iPad in landscape is lg too, but a finger needs the 44 px (and iOS zooms below 16 px)
const FIELD_BOX =
	"h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3 outline-none transition-colors placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-50 aria-invalid:border-negative dark:bg-input/30 lg:pointer-fine:h-10";
// the text size apart: tailwind-merge does not know the type scale (text-body reads as a colour to it),
// so a field that wants another size swaps this string instead of overriding it
const FIELD_TEXT = "text-base lg:pointer-fine:text-body";
const FIELD = `${FIELD_BOX} ${FIELD_TEXT}`;

export const fieldClass = FIELD;

/** The iOS search field: filled, no border, 36 px (40 px under a finger), 16 px text on touch. Leave
 *  room on the left for the magnifier (pl-9). */
export const searchFieldClass =
	"h-9 w-full min-w-0 appearance-none rounded-xl bg-muted pr-3 pl-9 text-base outline-none transition-shadow placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/40 pointer-coarse:h-11 lg:pointer-fine:text-body [&::-webkit-search-cancel-button]:hidden";

/** What a number field accepts while typing: digits, a comma or dot, and spaces. */
export const numberChars = (v: string) =>
	v.replace(/[^\d\s.,'’\u00a0\u202f]/g, "");

/** The id of the error line FormField shows under a control (and the control points to it). */
export const errorId = (id: string) => `${id}-error`;

/** aria-invalid and aria-describedby for a control whose FormField shows `error`. */
export function invalidProps(id: string, error: string | null | undefined) {
	return error
		? { "aria-invalid": true as const, "aria-describedby": errorId(id) }
		: {};
}

/**
 * One error per field for a sheet's form. `check` shows the errors found on submit and, when there is
 * one, scrolls the first invalid field (in page order) into view and focuses it; `clear` removes a
 * field's error as soon as it is edited. Pass `formRef` to the <form>.
 */
export function useFieldErrors<K extends string>() {
	const formRef = useRef<HTMLFormElement>(null);
	const [errors, setErrors] = useState<Partial<Record<K, string>>>({});
	const check = (
		next: Partial<Record<K, string | false | null | undefined>>,
	) => {
		const found = Object.fromEntries(
			Object.entries(next).filter(([, v]) => Boolean(v)),
		) as Partial<Record<K, string>>;
		setErrors(found);
		if (Object.keys(found).length === 0) return true;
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
	};
	const clear = (k: K) =>
		setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));
	const reset = useCallback(() => setErrors({}), []);
	return { formRef, errors, check, clear, reset };
}

/**
 * A number with its unit ("120 g", "450 kcal"): typed as text ("12.5"), parsed by the caller with
 * parseDecimal. Only digits and separators get in while typing. `invalid` marks it and points it to
 * FormField's error.
 */
export function NumberInput({
	id,
	value,
	onChange,
	unit,
	placeholder = "0",
	invalid,
	autoFocus,
	className,
	large,
	enterKeyHint = "done",
	onBlur,
	"aria-describedby": describedBy,
}: {
	id: string;
	value: string;
	onChange: (v: string) => void;
	/** shown inside the field, on the right ("g", "kcal") */
	unit?: string;
	placeholder?: string;
	invalid?: boolean;
	autoFocus?: boolean;
	className?: string;
	large?: boolean;
	/** the keyboard's Enter key: "next" on a field that is not the form's last */
	enterKeyHint?: "done" | "next" | "go";
	/** when the field loses focus (a check that waits until they are done typing) */
	onBlur?: () => void;
	"aria-describedby"?: string;
}) {
	const { parseDecimal } = useFormat();
	// a word placeholder ("Unknown") needs the room: the unit shows once there is a number
	const showUnit = unit && (value !== "" || /^\d/.test(placeholder));
	return (
		<div className={cn("relative", className)}>
			<InputBase
				id={id}
				type="text"
				inputMode="decimal"
				autoComplete="off"
				enterKeyHint={enterKeyHint}
				autoFocus={autoFocus}
				placeholder={placeholder}
				value={value}
				aria-invalid={invalid || undefined}
				aria-describedby={describedBy ?? (invalid ? errorId(id) : undefined)}
				// letters never get in: what is left is a number or a typo in one ("12.5.0")
				onChange={(e) => onChange(numberChars(e.target.value))}
				onBlur={onBlur}
				// a prefilled 0 is replaced by what is typed, never "025"
				onFocus={(e) => {
					const el = e.currentTarget;
					if (parseDecimal(el.value) === 0)
						requestAnimationFrame(() => el.select());
				}}
				className={cn(
					FIELD_BOX,
					"amount",
					showUnit ? "pr-12" : undefined,
					large
						? "h-14 rounded-2xl font-semibold text-figure lg:pointer-fine:h-14"
						: FIELD_TEXT,
				)}
			/>
			{showUnit ? (
				<span
					aria-hidden="true"
					className={`-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground ${large ? "text-title" : ""}`}
				>
					{unit}
				</span>
			) : null}
		</div>
	);
}

type OptionProps = {
	value?: string | number;
	disabled?: boolean;
	children?: ReactNode;
};

/** The plain text of an option's content ("120 g", "Lunch"). */
function textOf(node: ReactNode): string {
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(textOf).join("");
	if (isValidElement<{ children?: ReactNode }>(node))
		return textOf(node.props.children);
	return "";
}

/** The <option>s among a select's children, as the library select's items. */
function optionsOf(children: ReactNode) {
	return Children.toArray(children).flatMap((child) => {
		if (!isValidElement<OptionProps>(child) || child.type !== "option")
			return [];
		const label = textOf(child.props.children);
		return [
			{
				value: String(child.props.value ?? label),
				label,
				disabled: child.props.disabled,
			},
		];
	});
}

/**
 * A select styled like the fields, written with <option> children as a native one was; the library's
 * select draws it (a combobox and its listbox).
 */
export function NativeSelect({
	id,
	value,
	onChange,
	children,
	className,
	invalid,
	large,
	"aria-label": ariaLabel,
}: {
	id?: string;
	value: string;
	onChange: (v: string) => void;
	children: React.ReactNode;
	className?: string;
	invalid?: boolean;
	/** 56 px and rounder, beside a large NumberInput */
	large?: boolean;
	"aria-label"?: string;
}) {
	const options = optionsOf(children);
	return (
		<div className={cn("relative", className)}>
			<Select<string>
				items={options}
				value={value}
				onValueChange={(next) => {
					if (typeof next === "string") onChange(next);
				}}
			>
				<SelectTrigger
					id={id}
					aria-label={ariaLabel}
					aria-invalid={invalid || undefined}
					aria-describedby={invalid && id ? errorId(id) : undefined}
					className={cn(
						FIELD,
						large
							? "rounded-2xl data-[size=default]:h-14"
							: "data-[size=default]:h-11 lg:pointer-fine:data-[size=default]:h-10",
					)}
				>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{options.map((o) => (
						<SelectItem key={o.value} value={o.value} disabled={o.disabled}>
							{o.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}
