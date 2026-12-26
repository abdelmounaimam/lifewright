// Form controls for the finance sheets: an amount in the person's currency (decimal keypad on a phone,
// the symbol on the side their locale writes it), an envelope picker, a category picker (grouped by
// envelope, a tap picks).

import { RowList } from "@lifewright/app/screen";
import { ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@lifewright/ui/select";
import { cn } from "@lifewright/ui/utils";
import { CheckIcon } from "lucide-react";
import {
	Children,
	isValidElement,
	type ReactNode,
	useCallback,
	useRef,
	useState,
} from "react";

import type { CategoryCode } from "#/bank/categorize";
import { ENVELOPES, type EnvelopeId, type Shown } from "#/finance/contract";
import { categoryGroups, categoryLabel } from "#/lib/categories";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";

import { EnvelopeGlyph } from "./icons";
import { Well } from "./ui";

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

/** What an amount field accepts while typing: digits, a comma or dot, spaces, an apostrophe (thousands in
 *  some places) and a currency sign. */
export const amountChars = (v: string) =>
	v.replace(/[^\d\s.,'’\p{Sc}\u00a0\u202f]/gu, "");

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
 * An amount in the person's currency: typed as text ("12.50"), parsed by the caller with parseAmount.
 * Only digits, separators and a currency sign are accepted while typing. `invalid` marks it and points it to FormField's error.
 */
export function MoneyInput({
	id,
	value,
	onChange,
	placeholder = "0",
	invalid,
	autoFocus,
	className,
	large,
	"aria-describedby": describedBy,
}: {
	id: string;
	value: string;
	onChange: (v: string) => void;
	placeholder?: string;
	invalid?: boolean;
	autoFocus?: boolean;
	className?: string;
	large?: boolean;
	"aria-describedby"?: string;
}) {
	const { symbol, symbolFirst, parseAmount, centsToInput } = useFormat();
	// room for the symbol: one sign ("£"), or letters ("CHF")
	const wide = symbol.length > 1;
	const pad = symbolFirst ? (wide ? "pl-13" : "pl-7") : wide ? "pr-13" : "pr-9";
	return (
		<div className={cn("relative", className)}>
			<InputBase
				id={id}
				type="text"
				inputMode="decimal"
				autoComplete="off"
				enterKeyHint="done"
				// biome-ignore lint/a11y/noAutofocus: a sheet opened to type an amount
				autoFocus={autoFocus}
				placeholder={placeholder}
				value={value}
				aria-invalid={invalid || undefined}
				aria-describedby={describedBy ?? (invalid ? errorId(id) : undefined)}
				// letters never get in: what is left is a number or a typo in one ("12.5.0")
				onChange={(e) => onChange(amountChars(e.target.value))}
				// a prefilled 0 is replaced by what is typed, never "025"
				onFocus={(e) => {
					const el = e.currentTarget;
					if (parseAmount(el.value) === 0)
						requestAnimationFrame(() => el.select());
				}}
				// left, a typed amount reads like every amount around it: "1805" becomes "1,805", "12.5"
				// becomes "12.50" (a typo stays as typed, for the form's error to point at)
				onBlur={(e) => {
					const cents = parseAmount(e.currentTarget.value);
					if (cents === null) return;
					const grouped = centsToInput(cents);
					if (grouped !== e.currentTarget.value) onChange(grouped);
				}}
				className={cn(
					FIELD_BOX,
					"amount",
					pad,
					large
						? "h-14 rounded-2xl font-semibold text-figure lg:pointer-fine:h-14"
						: FIELD_TEXT,
				)}
			/>
			<span
				aria-hidden="true"
				className={cn(
					"-translate-y-1/2 pointer-events-none absolute top-1/2 text-muted-foreground",
					symbolFirst ? "left-3" : "right-3",
					large && "text-title",
				)}
			>
				{symbol}
			</span>
		</div>
	);
}

type OptionProps = {
	value?: string | number;
	disabled?: boolean;
	children?: ReactNode;
};

type SelectOption = { value: string; label: string; disabled?: boolean };
type SelectSection =
	| { option: SelectOption }
	| { group: { label: string; options: SelectOption[] } };

/** The plain text of an option's content ("Groceries", "All accounts"). */
function textOf(node: ReactNode): string {
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(textOf).join("");
	if (isValidElement<{ children?: ReactNode }>(node))
		return textOf(node.props.children);
	return "";
}

/** One <option> as the library select's item, or null for anything else. */
function optionOf(child: ReactNode): SelectOption | null {
	if (!isValidElement<OptionProps>(child) || child.type !== "option")
		return null;
	const label = textOf(child.props.children);
	return {
		value: String(child.props.value ?? label),
		label,
		disabled: child.props.disabled,
	};
}

/** The <option>s and <optgroup>s among a select's children, in order: a loose option, or a group
 *  under its label. */
function sectionsOf(children: ReactNode): SelectSection[] {
	return Children.toArray(children).flatMap((child): SelectSection[] => {
		const option = optionOf(child);
		if (option) return [{ option }];
		if (
			isValidElement<{ label?: string; children?: ReactNode }>(child) &&
			child.type === "optgroup"
		) {
			const options = Children.toArray(child.props.children).flatMap((c) => {
				const o = optionOf(c);
				return o ? [o] : [];
			});
			return [{ group: { label: child.props.label ?? "", options } }];
		}
		return [];
	});
}

/**
 * A select styled like the fields, written with <option> (and <optgroup>) children as a native one
 * was; the library's select draws it (a combobox and its listbox).
 */
export function NativeSelect({
	id,
	value,
	onChange,
	children,
	className,
	invalid,
	"aria-label": ariaLabel,
}: {
	id?: string;
	value: string;
	onChange: (v: string) => void;
	children: React.ReactNode;
	className?: string;
	invalid?: boolean;
	"aria-label"?: string;
}) {
	const sections = sectionsOf(children);
	const items = sections.flatMap((s) =>
		"option" in s ? [s.option] : s.group.options,
	);
	const item = (o: SelectOption) => (
		<SelectItem key={o.value} value={o.value} disabled={o.disabled}>
			{o.label}
		</SelectItem>
	);
	return (
		<div className={cn("relative", className)}>
			<Select<string>
				items={items}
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
						"data-[size=default]:h-11 lg:pointer-fine:data-[size=default]:h-10",
					)}
				>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{sections.map((s) =>
						"option" in s ? (
							item(s.option)
						) : (
							<SelectGroup key={`group-${s.group.label}`}>
								<SelectLabel>{s.group.label}</SelectLabel>
								{s.group.options.map(item)}
							</SelectGroup>
						),
					)}
				</SelectContent>
			</Select>
		</div>
	);
}

/** Envelope picker; `filter` limits the kinds offered, `none` adds an empty first option. */
export function EnvelopeSelect({
	id,
	value,
	onChange,
	none,
	filter,
	exclude,
}: {
	id?: string;
	value: EnvelopeId | "";
	onChange: (v: EnvelopeId | "") => void;
	none?: string;
	filter?: (e: (typeof ENVELOPES)[number]) => boolean;
	exclude?: EnvelopeId;
}) {
	return (
		<NativeSelect
			id={id}
			value={value}
			onChange={(v) => onChange(v as EnvelopeId | "")}
		>
			{none !== undefined ? <option value="">{none}</option> : null}
			{ENVELOPES.filter(
				(e) => (filter ? filter(e) : true) && e.id !== exclude,
			).map((e) => (
				<option key={e.id} value={e.id}>
					{e.label}
				</option>
			))}
		</NativeSelect>
	);
}

/** The picker's groups, each under its envelope's name: the three fixed envelopes as one "Fixed
 *  charges" group (as Month and Activity name them), the others in plan order, then "Not spending".
 *  "Uncategorised" is left out: it comes last, alone. */
function pickerGroups(shown: Shown) {
	const all = categoryGroups(shown);
	const fixed = new Set<string>(
		ENVELOPES.filter((e) => e.kind === "fixed").map((e) => e.label),
	);
	return [
		{
			label: "Fixed charges",
			codes: all.filter((g) => fixed.has(g.label)).flatMap((g) => g.codes),
		},
		...all.filter((g) => !fixed.has(g.label) && !g.codes.includes("OTHER")),
	].filter((g) => g.codes.length > 0);
}

/**
 * The category picker: inset grouped lists, each under the name of the envelope it counts in ("Fixed
 * charges", "Groceries", "Personal & shopping"...), then "Uncategorised" last and alone. A tap picks:
 * the caller commits it at once, there is no Save. Buttons, not radios, so an arrow key never commits
 * by accident; the current one carries a check.
 */
export function CategoryPicker({
	value,
	onPick,
	disabled,
}: {
	value: CategoryCode;
	onPick: (c: CategoryCode) => void;
	disabled?: boolean;
}) {
	const shown = useShown();
	const option = (code: CategoryCode) => {
		const checked = value === code;
		return (
			<ButtonBase
				key={code}
				type="button"
				disabled={disabled}
				aria-current={checked || undefined}
				onClick={() => onPick(code)}
				className="pressable flex min-h-13 w-full cursor-pointer items-center gap-3 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 disabled:cursor-default"
			>
				<EnvelopeGlyph
					category={code}
					className={cn("size-9", checked && "bg-primary-soft text-primary")}
				/>
				<span
					className={`min-w-0 flex-1 text-body leading-tight ${checked ? "font-medium" : ""}`}
				>
					{categoryLabel(code)}
				</span>
				{checked ? (
					<CheckIcon
						className="size-4 shrink-0 text-primary"
						aria-hidden="true"
						strokeWidth={2.5}
					/>
				) : null}
			</ButtonBase>
		);
	};
	// the line starts at the text column: 12 px padding, the 36 px tile, 12 px gap
	const list = (codes: CategoryCode[]) => (
		<Well className="overflow-hidden p-0">
			<RowList as="div" inset={60}>
				{codes.map(option)}
			</RowList>
		</Well>
	);
	return (
		<div className="flex flex-col gap-4">
			{pickerGroups(shown).map((g) => (
				<section
					key={g.label}
					aria-label={g.label}
					className="flex flex-col gap-1.5"
				>
					<h3 className="px-3 font-medium text-caption text-muted-foreground">
						{g.label}
					</h3>
					{list(g.codes)}
				</section>
			))}
			{list(["OTHER"])}
		</div>
	);
}
