import { parseNumber } from "@lifewright/app/numbers";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { FormField, useFieldErrors } from "@lifewright/ui/form";
import { NumberInput } from "@lifewright/ui/number-input";
import { useState } from "react";

import { useMoney } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { changeChoices } from "#/profile/profile.functions";

/** What the field proposes. It counts only once they have kept it. */
const PROPOSED = "5";

/** How much pictures may cost in a month, with the price of one beside it. */
function LimitField({
	value,
	error,
	onChange,
}: {
	value: string;
	error?: string;
	onChange: (typed: string) => void;
}) {
	const money = useMoney();
	const { usd } = useFormat();
	const { locale } = useViewer();
	const one = money.priceUsd.medium;
	const limit = parseNumber(value, { locale });
	const n = limit === null ? 0 : Math.floor(limit / one + 1e-9);
	return (
		<FormField
			htmlFor="month-limit"
			label="For pictures, at most in a month"
			error={error}
			hint={`One picture costs about ${usd(one)}, paid on your own key${n > 0 ? `: this is about ${n} of them` : ""}. At the limit, none is made until the next month. You can change it in Settings.`}
		>
			<NumberInput
				id="month-limit"
				unit="$"
				unitFirst
				value={value}
				invalid={Boolean(error)}
				onChange={onChange}
			/>
		</FormField>
	);
}

/** The amount that was typed, and what is wrong with it. */
export function useMonthLimit() {
	const money = useMoney();
	const { usd } = useFormat();
	const { locale } = useViewer();
	const [typed, setTyped] = useState(PROPOSED);
	const { formRef, errors, check, clear } = useFieldErrors<
		"limit",
		HTMLDivElement
	>();
	const least = money.priceUsd.low;
	return {
		formRef,
		field: (
			<LimitField
				value={typed}
				error={errors.limit}
				onChange={(v) => {
					clear("limit");
					setTyped(v);
				}}
			/>
		),
		/** null: it cannot be kept, and the field says why */
		read: () => {
			const n = parseNumber(typed, { locale });
			const wrong =
				n === null || n > 1000
					? "Enter an amount, up to 1000 dollars."
					: n < least &&
						`The least expensive picture costs about ${usd(least)}: enter more, or close this and none is made.`;
			return check({ limit: wrong }) ? n : null;
		},
	};
}

/** On the photos: a photo is looked at on their key when it arrives, so the limit is said before the first one. */
export function LimitFirst() {
	const { formRef, field, read } = useMonthLimit();
	const { run, busy } = useWrite();
	return (
		<div
			ref={formRef}
			className="flex flex-col items-start gap-4 p-5 ring-1 ring-foreground ring-inset"
		>
			<p className="text-sm">
				A photo is looked at when it arrives, for about a cent, and serves the
				pictures you ask for later. First say how much all of it may cost.
			</p>
			{field}
			<Button
				disabled={busy}
				onClick={() => {
					const monthlyLimitUsd = read();
					if (monthlyLimitUsd !== null)
						void run(() => changeChoices({ data: { monthlyLimitUsd } }));
				}}
			>
				Keep this limit
			</Button>
		</div>
	);
}
