// How the pay comes: once a month on its day, or every two weeks, every week, twice a month, or on no fixed
// day, or not at all. The same questions on Today (the first pay) and in Settings.

import { fieldClass, FormField } from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { SelectField } from "@lifewright/ui/select-field";

import type { Cents, Settings } from "#/finance/contract";
import { PAY_COMES, type Rhythm } from "#/finance/engine/rhythm";

type Payday = Settings["payday"];
type Every = Rhythm["every"];

export interface PayDays {
	every: Every;
	/** once a month: its day */
	rule: string;
	/** every week or two: the date of the last one */
	from: string;
	/** twice a month */
	days: [string, string];
}

const WIDE = "max-sm:col-span-2";
const LAST = "last_business_day";
/** Once a month, on a day nobody knows: it is expected some day of the month. */
const UNKNOWN = "unknown";

/** Money comes when it comes, or not at the moment: they say what they live on, not what they earn. */
export const noPayToCome = ({ every }: PayDays): boolean =>
	every === "changes" || every === "none";

export const payDaysOf = (p?: Payday): PayDays => ({
	every: p?.rhythm?.every ?? "month",
	// day 31 is the last working day too
	rule:
		p?.rhythm?.every === "month"
			? UNKNOWN
			: String(p?.rule === 31 ? LAST : (p?.rule ?? LAST)),
	from: p?.rhythm?.from ?? "",
	days: p?.rhythm?.days
		? [String(p.rhythm.days[0]), String(p.rhythm.days[1])]
		: ["15", "31"],
});

/** What is saved of it. */
export function paydayFrom(
	d: PayDays,
	eachCents: Cents | null,
): Pick<Payday, "rule"> & { rhythm: Rhythm | null } {
	const unknown = d.rule === UNKNOWN;
	const rule = d.rule === LAST || unknown ? LAST : Number(d.rule);
	if (d.every === "month" && !unknown) return { rule, rhythm: null };
	const [a, b] = d.days.map(Number) as [number, number];
	return {
		rule,
		rhythm: {
			every: d.every,
			from:
				d.every === "week" || d.every === "two_weeks" ? d.from || null : null,
			days: d.every === "twice" ? [Math.min(a, b), Math.max(a, b)] : null,
			eachCents: d.every === "month" || noPayToCome(d) ? null : eachCents,
		},
	};
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DAYS = Array.from({ length: 30 }, (_, i) => ({
	value: String(i + 1),
	label: `Day ${i + 1}`,
}));

/** Fields of a parent with two columns: on a phone, only the two days of a pay that comes twice stand side by side. */
export function PayDaysFields({
	id,
	value,
	onChange,
	today,
}: {
	id: string;
	value: PayDays;
	onChange: (d: PayDays) => void;
	today?: string;
}) {
	const { every } = value;
	const day = (
		label: string,
		key: string,
		v: string,
		set: (v: string) => void,
		last: string,
		className?: string,
		more: { value: string; label: string }[] = [],
	) => (
		<FormField label={label} htmlFor={`${id}-${key}`} className={className}>
			<SelectField
				id={`${id}-${key}`}
				value={v}
				onChange={set}
				options={[
					// two side by side on a phone: the short word
					{
						value: last,
						label: every === "twice" ? "Last day" : "Last working day",
					},
					...DAYS,
					...more,
				]}
			/>
		</FormField>
	);
	return (
		<>
			<FormField
				label="It comes"
				htmlFor={`${id}-every`}
				className={
					noPayToCome(value) || every === "twice" ? "col-span-2" : WIDE
				}
			>
				<SelectField
					id={`${id}-every`}
					value={every}
					onChange={(v) => onChange({ ...value, every: v as Every })}
					options={Object.entries(PAY_COMES).map(([v, label]) => ({
						value: v,
						label: capital(label),
					}))}
				/>
			</FormField>
			{every === "month"
				? day(
						"On which day",
						"rule",
						value.rule,
						(rule) => onChange({ ...value, rule }),
						LAST,
						WIDE,
						[{ value: UNKNOWN, label: "I do not know" }],
					)
				: null}
			{every === "two_weeks" || every === "week" ? (
				<FormField
					label="The last one came on"
					htmlFor={`${id}-from`}
					className={WIDE}
				>
					<InputBase
						id={`${id}-from`}
						type="date"
						max={today}
						value={value.from}
						onChange={(e) => onChange({ ...value, from: e.target.value })}
						className={fieldClass}
					/>
				</FormField>
			) : null}
			{every === "twice" ? (
				<>
					{day(
						"The first",
						"first",
						value.days[0],
						(v) => onChange({ ...value, days: [v, value.days[1]] }),
						"31",
					)}
					{day(
						"The second",
						"second",
						value.days[1],
						(v) => onChange({ ...value, days: [value.days[0], v] }),
						"31",
					)}
				</>
			) : null}
		</>
	);
}
