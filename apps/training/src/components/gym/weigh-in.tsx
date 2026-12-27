// The morning weigh-in: one field, one button. It sits in a card at the top of Progress, Body tab; the
// 7-day average shows right under it there. When the body weight comes from the food app (the database holds
// its weigh-ins, src/gym/body-weight.ts) the card only says so, with today's weigh-in from there: the
// weight is logged in that app, never a second copy here.

import { Button } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { ScaleIcon } from "lucide-react";
import { useState } from "react";

import { WEIGHT_IN_FOOD } from "#/gym/body-weight";
import { fmtBody } from "#/gym/logic";
import { bodyUnit, fmtNum, toKg } from "#/gym/measure";
import { logBody, today, useBodySource, useBook } from "#/gym/store";

import { CARD } from "./group";

export function WeighIn({ className }: { className?: string }) {
	const source = useBodySource();
	return source.from === "food" ? (
		<WeightFromFood className={className} />
	) : (
		<OwnWeighIn className={className} />
	);
}

function WeightFromFood({ className }: { className?: string }) {
	const book = useBook();
	const t = today();
	const todays = Object.values(book.body).find(
		(b) => b.date === t && !b.deleted && b.weight,
	);
	return (
		<div className={cn(CARD, "flex items-center gap-3 p-4", className)}>
			<ScaleIcon
				className="size-5 shrink-0 text-muted-foreground"
				aria-hidden="true"
			/>
			<div className="flex flex-col gap-1">
				<p className="font-medium text-sm tabular-nums">
					{todays
						? `${fmtBody(todays.weight)} today, from your food app`
						: "No weigh-in in your food app today yet"}
				</p>
				<p className="text-muted-foreground text-xs">
					{WEIGHT_IN_FOOD} Weigh in after waking up. The 7-day average is what
					counts, never a single weigh-in.
				</p>
			</div>
		</div>
	);
}

function OwnWeighIn({ className }: { className?: string }) {
	const book = useBook();
	const t = today();
	const todays = Object.values(book.body).find(
		(b) => b.date === t && !b.deleted,
	);
	const [val, setVal] = useState("");
	const [error, setError] = useState<string | null>(null);
	const save = () => {
		const n = Number(val.replace(",", ".").trim());
		const fail = (msg: string) => {
			setError(msg);
			// the keyboard can hide the message: bring it into view
			requestAnimationFrame(() =>
				document.getElementById("weigh-error")?.scrollIntoView({
					block: "center",
					behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
						? "auto"
						: "smooth",
				}),
			);
		};
		const example = `${bodyUnit()}, for example ${fmtNum(bodyUnit() === "lb" ? 158.4 : 71.8)}`;
		if (!val.trim()) return fail(`Type your weight in ${example} first.`);
		const kg = toKg(n, bodyUnit());
		if (!(kg > 30 && kg < 300))
			return fail(
				`“${val}” doesn’t look like a body weight. Type it in ${example}.`,
			);
		setError(null);
		logBody(t, { weight: kg });
		setVal("");
		toast.success(`${fmtBody(kg)} saved for today`);
	};
	return (
		<div className={cn(CARD, "flex flex-col gap-3 p-4", className)}>
			<form
				className="flex items-center gap-2"
				onSubmit={(e) => {
					e.preventDefault();
					save();
				}}
			>
				<label className="relative flex-1">
					<span className="sr-only">Body weight in {bodyUnit()}</span>
					<ScaleIcon
						className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3.5 size-5 text-muted-foreground"
						aria-hidden="true"
					/>
					<InputBase
						inputMode="decimal"
						value={val}
						aria-invalid={Boolean(error)}
						aria-describedby={error ? "weigh-error" : "weigh-hint"}
						onChange={(e) => {
							setVal(e.target.value);
							setError(null);
						}}
						placeholder={
							todays?.weight
								? `${fmtBody(todays.weight)} today`
								: `Weight in ${bodyUnit()}`
						}
						className="h-12 w-full rounded-2xl bg-muted pr-4 pl-11 text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:ring-2 aria-invalid:ring-destructive"
					/>
				</label>
				<Button
					type="submit"
					// a weight already logged today: the button only corrects it
					variant={todays ? "secondary" : "default"}
					className="h-12 px-6"
				>
					{todays ? "Update" : "Save"}
				</Button>
			</form>
			{error ? (
				<p
					id="weigh-error"
					role="alert"
					className="px-1 text-destructive text-sm"
				>
					{error}
				</p>
			) : (
				<p id="weigh-hint" className="px-1 text-muted-foreground text-xs">
					Weigh in after waking up. The 7-day average is what counts, never a
					single weigh-in.
				</p>
			)}
		</div>
	);
}
