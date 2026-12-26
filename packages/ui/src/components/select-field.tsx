// One choice of a list, drawn like the other fields of a form. For a few short words that fit on a line,
// `segmented` shows them all at once.
//
//   <SelectField id="meal" value={meal} options={MEALS} onChange={setMeal} />
//   <SelectField aria-label="Account" value={id} onChange={setId}
//     options={[{ value: "", label: "All" }, { label: "Closed", options: closed }]} />

import { cn } from "../lib/utils";
import { errorId, fieldClass } from "./form";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "./select";

export type SelectOption<T extends string = string> = {
	value: T;
	label: string;
	disabled?: boolean;
};
/** Options under a name of their own. */
export type SelectOptionGroup<T extends string = string> = {
	label: string;
	options: readonly SelectOption<T>[];
};

export function SelectField<T extends string>({
	id,
	value,
	onChange,
	options,
	placeholder,
	invalid,
	large,
	className,
	"aria-label": ariaLabel,
}: {
	id?: string;
	/** null: nothing is chosen yet, `placeholder` shows */
	value: T | null;
	onChange: (value: T) => void;
	options: readonly (SelectOption<T> | SelectOptionGroup<T>)[];
	placeholder?: string;
	/** marks the field, and points it to the error of its FormField */
	invalid?: boolean;
	/** 56 px, beside a large NumberInput */
	large?: boolean;
	className?: string;
	/** when no label points to it */
	"aria-label"?: string;
}) {
	const item = (o: SelectOption<T>) => (
		<SelectItem key={o.value} value={o.value} disabled={o.disabled}>
			{o.label}
		</SelectItem>
	);
	return (
		<Select<string>
			items={options.flatMap((o) => ("options" in o ? [...o.options] : [o]))}
			value={value}
			onValueChange={(next) => {
				if (typeof next === "string") onChange(next as T);
			}}
		>
			<SelectTrigger
				id={id}
				aria-label={ariaLabel}
				aria-invalid={invalid || undefined}
				aria-describedby={invalid && id ? errorId(id) : undefined}
				className={cn(
					fieldClass,
					large
						? "rounded-2xl data-[size=default]:h-14"
						: "data-[size=default]:h-11 lg:pointer-fine:data-[size=default]:h-10",
					className,
				)}
			>
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectContent>
				{options.map((o) =>
					"options" in o ? (
						<SelectGroup key={`group ${o.label}`}>
							<SelectLabel>{o.label}</SelectLabel>
							{o.options.map(item)}
						</SelectGroup>
					) : (
						item(o)
					),
				)}
			</SelectContent>
		</Select>
	);
}
