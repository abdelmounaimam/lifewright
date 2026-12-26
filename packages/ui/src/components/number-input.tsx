// A number with its unit in the field: an amount ("£"), a weight ("g"), a duration ("months"). It is
// text, on the phone's decimal keypad: `parseNumber` of @lifewright/app/numbers reads what was typed.
// Letters never get in, so what is left is a number, or a slip in one ("12.5.0") that the form points at.
//
//   <NumberInput id="rent" unit="€" value={rent} onChange={setRent} />

import { cn } from "../lib/utils";
import { errorId, fieldClass } from "./form";
import { InputBase } from "./input";

/** What a number is made of: digits, a comma or a dot, what groups thousands, a currency sign. */
export const numberChars = (typed: string) =>
	typed.replace(/[^\d\s.,'’\p{Sc}]/gu, "");

/** A zero, however it is written: "0", "0.00". */
const isZero = (typed: string) => /^0+([.,]0*)?$/.test(typed.trim());

export function NumberInput({
	id,
	value,
	onChange,
	unit,
	unitFirst = false,
	placeholder = "0",
	invalid,
	large,
	enterKeyHint = "done",
	onBlur,
	autoFocus,
	className,
	"aria-label": ariaLabel,
	"aria-describedby": describedBy,
}: {
	id: string;
	value: string;
	onChange: (typed: string) => void;
	unit?: string;
	/** before the number, where the locale writes its currency there */
	unitFirst?: boolean;
	/** a word ("Unknown"), or nothing, takes the place of the unit until there is a number */
	placeholder?: string;
	/** marks the field, and points it to the error of its FormField */
	invalid?: boolean;
	/** the figure of the sheet: 56 px and big digits */
	large?: boolean;
	/** the Enter key of the keyboard: "next" on a field that is not the last */
	enterKeyHint?: "done" | "next" | "go";
	onBlur?: () => void;
	autoFocus?: boolean;
	className?: string;
	"aria-label"?: string;
	"aria-describedby"?: string;
}) {
	const showUnit = unit && (value !== "" || /^\d/.test(placeholder));
	// room for one sign ("£"), or for letters ("kcal", "CHF")
	const wide = (unit?.length ?? 0) > 1;
	const room = unitFirst ? (wide ? "pl-13" : "pl-7") : wide ? "pr-13" : "pr-9";
	return (
		<div className={cn("relative", className)}>
			<InputBase
				id={id}
				type="text"
				inputMode="decimal"
				autoComplete="off"
				enterKeyHint={enterKeyHint}
				// a sheet opened to type one number
				autoFocus={autoFocus}
				placeholder={placeholder}
				value={value}
				aria-label={ariaLabel}
				aria-invalid={invalid || undefined}
				aria-describedby={describedBy ?? (invalid ? errorId(id) : undefined)}
				onChange={(e) => onChange(numberChars(e.target.value))}
				onBlur={onBlur}
				// a zero that was there is replaced by what is typed, never "025"
				onFocus={(e) => {
					const el = e.currentTarget;
					if (isZero(el.value)) requestAnimationFrame(() => el.select());
				}}
				className={cn(
					fieldClass,
					"amount",
					showUnit && room,
					large &&
						"h-14 rounded-2xl font-semibold text-figure lg:pointer-fine:h-14 lg:pointer-fine:text-figure",
				)}
			/>
			{showUnit ? (
				<span
					aria-hidden="true"
					className={cn(
						"-translate-y-1/2 pointer-events-none absolute top-1/2 text-muted-foreground",
						unitFirst ? "left-3" : "right-3",
						large && "text-title",
					)}
				>
					{unit}
				</span>
			) : null}
		</div>
	);
}
