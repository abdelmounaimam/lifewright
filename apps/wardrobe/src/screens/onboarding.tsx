import { parseNumber } from "@lifewright/app/numbers";
import { APP, useViewer, useWrite } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { InputBase } from "@lifewright/ui/input";
import { Progress } from "@lifewright/ui/progress";
import { cn } from "@lifewright/ui/utils";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";

import { DrawnText, preloadDrawnText } from "#/components/drawn-text";
import {
	ClothesFields,
	clothesDraftOf,
	clothesOf,
	SIDE_LABEL,
} from "#/components/profile/clothes-fields";
import {
	changeFor,
	draftOf,
	Field,
	INPUT,
	SizeFields,
	useBodyUnits,
} from "#/components/profile/profile-fields";
import { changed, NOT_SAID } from "#/lib/answers";
import type { Choices, FirstStep, Profile } from "#/lib/contract";
import { useChoices, useProfile } from "#/lib/data";
import { useFormat } from "#/lib/format";
import { scrollAppToTop } from "#/lib/shell";
import {
	changeChoices,
	finishOnboarding,
	passStep,
} from "#/profile/profile.functions";

/*
 * The first visit: shown instead of the app until it is over. It asks only what setup knows nothing of, a step at a
 * time, none of them required. The server keeps which ones are behind them, so whoever closes the app in the middle
 * goes on from there, on any device. The welcome then shows what is known: a line is tapped to correct it.
 */

/** What a line of the welcome opens. The steps of the first visit, and the budget, which it never asks. */
type Part = FirstStep | "budget";

const PART: Record<Part, { title: string; lead: string }> = {
	clothes: {
		title: "Your clothes",
		lead: "What is proposed to you is chosen with it. All of it can be passed, and changed later in Settings.",
	},
	sizes: {
		title: "Your sizes",
		lead: "The sizes of each piece you add are read for yours.",
	},
	budget: {
		title: "Your budget",
		lead: "The list to buy is held against it. Without one, the list only adds up.",
	},
};

export function Onboarding() {
	const profile = useProfile();
	const { name } = useViewer();
	// how many steps this visit has is settled when it opens: one that is passed stays in the count
	const [steps] = useState(profile.toAsk);
	const [index, setIndex] = useState(0);
	const [correcting, setCorrecting] = useState<Part | null>(null);
	const [dir, setDir] = useState<"next" | "back">("next");
	const [welcomed, setWelcomed] = useState(false);
	const { run, busy } = useWrite();
	const router = useRouter();
	const step = steps[index];
	// The welcome draws its title from outlines loaded on demand: fetched during the last step.
	useEffect(() => {
		if (index >= steps.length - 1) void preloadDrawnText();
	}, [index, steps]);

	// The app opens on the fitting room, whatever address the first visit was reached from.
	const enter = async () => {
		await router.navigate({ to: "/", search: {}, replace: true });
		await run(() => finishOnboarding());
	};
	const go = (to: number) => {
		setDir(to > index ? "next" : "back");
		setIndex(to);
		scrollAppToTop();
	};
	const correct = (part: Part | null) => {
		setDir(part ? "next" : "back");
		setCorrecting(part);
		scrollAppToTop();
	};
	const count = steps.length + 1;

	if (correcting)
		return (
			<PartScreen
				key={correcting}
				part={correcting}
				at={count - 1}
				of={count}
				dir={dir}
				correcting
				label="Keep it"
				onBack={() => correct(null)}
				onKeep={async (write) => {
					if (await run(write)) correct(null);
				}}
			/>
		);
	if (step)
		return (
			<PartScreen
				key={step}
				part={step}
				at={index}
				of={count}
				dir={dir}
				label="Next"
				onBack={index > 0 ? () => go(index - 1) : undefined}
				onLater={() => void enter()}
				// The next step shows at once; if the server refuses, the toast says why and the step comes back.
				onKeep={async (write) => {
					const at = index;
					go(at + 1);
					if (!(await run(write))) go(at);
				}}
			/>
		);
	return (
		<Shell
			at={count - 1}
			of={count}
			footer={
				<Footer>
					<Button
						size="lg"
						onClick={() => void enter()}
						disabled={busy}
						className="h-13 w-full pointer-coarse:h-13"
					>
						Open the fitting room
					</Button>
				</Footer>
			}
		>
			<Welcome
				name={name?.trim() ?? ""}
				drawn={welcomed}
				onDrawn={() => setWelcomed(true)}
				onCorrect={correct}
			/>
		</Shell>
	);
}

/** One part, asked or corrected: its fields, and what is typed until it is kept. */
function PartScreen({
	part,
	at,
	of,
	dir,
	correcting = false,
	label,
	onBack,
	onLater,
	onKeep,
}: {
	part: Part;
	at: number;
	of: number;
	dir: "next" | "back";
	correcting?: boolean;
	label: string;
	onBack?: () => void;
	onLater?: () => void;
	onKeep: (write: () => Promise<unknown>) => Promise<void>;
}) {
	const profile = useProfile();
	const choices = useChoices();
	const { locale } = useViewer();
	const units = useBodyUnits();
	const [sizes, setSizes] = useState(() => draftOf(profile, units));
	const [clothes, setClothes] = useState(() => clothesDraftOf(choices));
	const [budget, setBudget] = useState({
		amount:
			choices.budget?.toLocaleString(locale, {
				maximumFractionDigits: 2,
				useGrouping: false,
			}) ?? "",
		by: choices.budgetBy ?? "",
	});
	const typed = budget.amount.trim();
	const amount = typed ? parseNumber(typed, { locale }) : null;
	const wrong = typed !== "" && (amount === null || amount > 1_000_000);

	const write = (): Promise<unknown> => {
		if (part === "budget")
			return changeChoices({
				data: changed(
					{
						budget: amount,
						budgetBy: amount === null ? null : budget.by || null,
					},
					choices,
				),
			});
		return passStep({
			data:
				part === "clothes"
					? { step: part, choices: changed(clothesOf(clothes), choices) }
					: {
							step: part,
							profile: {
								sizes: changed(
									changeFor("sizes", sizes).sizes ?? {},
									profile.sizes,
								),
							},
						},
		});
	};
	return (
		<Shell
			at={at}
			of={of}
			onLater={onLater}
			footer={
				<Footer>
					{onBack && (
						<Button
							variant="outline"
							size="lg"
							onClick={onBack}
							className="h-12 px-4 pointer-coarse:h-12"
						>
							<ArrowLeftIcon className="size-3.5" /> Back
						</Button>
					)}
					<div className="flex flex-1 justify-end gap-2">
						<Button
							size="lg"
							disabled={part === "budget" && wrong}
							onClick={() => void onKeep(write)}
							className="h-12 min-w-36 flex-1 px-6 pointer-coarse:h-12 sm:flex-none"
						>
							{label}
						</Button>
					</div>
				</Footer>
			}
		>
			<div className="onboarding-step flex flex-1 flex-col" data-dir={dir}>
				<header className="flex flex-col gap-3 pt-8 pb-9 sm:pt-12">
					{!correcting && of > 2 && (
						<span className="caps text-muted-foreground">
							Step {at + 1} of {of - 1}
						</span>
					)}
					<h1 className="wordmark text-[2.5rem] leading-none sm:text-6xl">
						{PART[part].title}
					</h1>
					<p className="max-w-prose text-sm text-muted-foreground">
						{PART[part].lead}
					</p>
				</header>
				{part === "clothes" && (
					<ClothesFields
						draft={clothes}
						set={(change) => setClothes((d) => ({ ...d, ...change }))}
						withFollows={correcting && choices.follows !== null}
					/>
				)}
				{part === "sizes" && (
					<SizeFields
						draft={sizes}
						set={(change) => setSizes((d) => ({ ...d, ...change }))}
					/>
				)}
				{part === "budget" && (
					<BudgetFields value={budget} wrong={wrong} onChange={setBudget} />
				)}
			</div>
		</Shell>
	);
}

type Budget = { amount: string; by: string };

function BudgetFields({
	value,
	wrong,
	onChange,
}: {
	value: Budget;
	wrong: boolean;
	onChange: (budget: Budget) => void;
}) {
	const { currency } = useViewer();
	return (
		<div className="flex flex-col gap-9">
			<Field label={`For clothes, in all (${currency})`}>
				<InputBase
					aria-label={`For clothes, in all, in ${currency}`}
					aria-invalid={wrong || undefined}
					inputMode="decimal"
					autoComplete="off"
					value={value.amount}
					onChange={(e) => onChange({ ...value, amount: e.target.value })}
					className={cn(INPUT, "tabular-nums", wrong && "border-destructive")}
				/>
				{wrong && (
					<span role="alert" className="text-xs text-destructive">
						Enter an amount, or leave it empty.
					</span>
				)}
			</Field>
			<Field label="By when">
				<InputBase
					type="date"
					aria-label="By when"
					value={value.by}
					disabled={!value.amount.trim()}
					onChange={(e) => onChange({ ...value, by: e.target.value })}
					className={cn(INPUT, "disabled:opacity-40")}
				/>
			</Field>
		</div>
	);
}

/**
 * Full screen, square: the wordmark, Later in the corner and the progress on top, the step in the middle, the footer
 * at the bottom. One column, every row centred the same way (max-w-3xl, mx-auto) with the same gutters (gutter-x), so
 * the step, the progress and the buttons line up on both sides.
 */
function Shell({
	at,
	of,
	footer,
	onLater,
	children,
}: {
	at: number;
	/** how many steps there are, the welcome included */
	of: number;
	footer?: ReactNode;
	/** passes everything that is left */
	onLater?: () => void;
	children: ReactNode;
}) {
	return (
		<div className="flex min-h-svh flex-col bg-card">
			<div className="onboarding-header sticky top-0 z-30">
				<div className="gutter-x mx-auto flex max-w-3xl items-center justify-between py-3 sm:py-4">
					<span className="wordmark text-xl leading-none sm:text-2xl">
						{APP.name}
					</span>
					{onLater && (
						<Button
							variant="ghost"
							size="sm"
							className="-mr-2.5 text-muted-foreground"
							onClick={onLater}
						>
							Later
						</Button>
					)}
				</div>
				{of > 1 && <ProgressBar at={at} of={of} />}
			</div>
			<main className="gutter-x mx-auto flex w-full max-w-3xl flex-1 flex-col pb-8">
				{children}
			</main>
			{footer}
		</div>
	);
}

/**
 * One segment a step under the header, the welcome last; the current one fills. The library's progress bar carries the
 * value for screen readers; the segments are its drawing.
 */
function ProgressBar({ at, of }: { at: number; of: number }) {
	return (
		<div className="onboarding-progress gutter-x relative mx-auto flex max-w-3xl gap-1 pb-2">
			{/* Out of the row's flow: a wrapper, since the bar's own position (relative) would win over sr-only. */}
			<span className="sr-only">
				<Progress value={at + 1} max={of} label="First visit" />
			</span>
			{Array.from({ length: of }, (_, i) => (
				<span key={i} aria-hidden className="h-[3px] flex-1 bg-foreground/10">
					<span
						className={cn(
							"onboarding-fill block h-full bg-primary",
							i <= at ? "w-full" : "w-0",
						)}
					/>
				</span>
			))}
		</div>
	);
}

function Footer({ children }: { children: ReactNode }) {
	return (
		<div className="bar onboarding-footer z-30 pb-[max(0.75rem,var(--safe-bottom))]">
			<div className="gutter-x mx-auto flex max-w-3xl items-center justify-between gap-3 pt-3">
				{children}
			</div>
		</div>
	);
}

/** What is known of them, a line each. What nobody said is said to be so. */
function knownLines(
	profile: Profile,
	choices: Choices,
	{ money, day, usd }: ReturnType<typeof useFormat>,
): { label: string; value: string | null; part: Part | null }[] {
	const { top, trousers, shoeEu } = profile.sizes;
	const each = [
		["top", top],
		["trousers", trousers],
		["shoes", shoeEu],
	] as const;
	const { side, occasions, refuses, budget, budgetBy, follows } = choices;
	const list = (x: string[] | null) =>
		x && (x.length ? x.join(", ") : "Nothing in particular");
	return [
		{ label: "Clothes", value: side && SIDE_LABEL[side], part: "clothes" },
		{ label: "Occasions", value: list(occasions), part: "clothes" },
		{ label: "Refused", value: list(refuses), part: "clothes" },
		{
			label: "Sizes",
			value: each.some(([, size]) => size)
				? each
						.map(([what, size]) => `${what} ${size ?? NOT_SAID.toLowerCase()}`)
						.join(", ")
				: null,
			part: "sizes",
		},
		{
			label: "Budget",
			value:
				budget === null
					? null
					: `${money(budget)}, ${budgetBy ? `by ${day(budgetBy)}` : "no day said yet"}`,
			part: "budget",
		},
		...(follows
			? [{ label: "Followed", value: follows, part: "clothes" as const }]
			: []),
		// asked before the first picture when it is not known: there is nothing to say about it here
		...(choices.monthlyLimitUsd === null
			? []
			: [
					{
						label: "Pictures",
						value: `${usd(choices.monthlyLimitUsd)} a month at most`,
						part: null,
					},
				]),
	];
}

/** After the last step, or at once when setup knew everything: the fitting room is theirs, and what it knows. */
function Welcome({
	name,
	drawn,
	onDrawn,
	onCorrect,
}: {
	name: string;
	/** it was drawn before: they come back from a correction */
	drawn: boolean;
	onDrawn: () => void;
	onCorrect: (part: Part) => void;
}) {
	const lines = knownLines(useProfile(), useChoices(), useFormat());
	const title = name ? `Welcome, ${name}` : "Welcome";
	// The title draws itself the first time only; the rest comes in once it is written.
	const [again] = useState(drawn);
	// and only in a browser: the server has no outlines to measure
	const [mounted, setMounted] = useState(false);
	useEffect(() => setMounted(true), []);
	// A long name is one word that cannot wrap: the title shrinks until its longest word fits the card (a capital of
	// the display face is about 0.75 em wide), so it never runs into the right padding.
	const longest = Math.max(...title.split(/\s+/).map((w) => w.length));
	const fit = {
		"--welcome-fit": `${(100 / (longest * 0.75)).toFixed(2)}cqw`,
	} as CSSProperties;
	const face =
		"wordmark text-[min(2.25rem,var(--welcome-fit))] leading-tight sm:text-[min(3rem,var(--welcome-fit))]";
	return (
		<div
			className="onboarding-welcome flex flex-1 flex-col items-center justify-center py-6 sm:py-12"
			data-drawn={drawn || undefined}
		>
			<section
				style={fit}
				className="@container flex w-full max-w-md flex-col gap-6 px-6 pt-7 pb-2 ring-1 ring-foreground sm:px-8"
			>
				<div className="flex flex-col gap-3">
					{again || !mounted ? (
						<h1 className={cn(face, !again && "invisible")}>{title}</h1>
					) : (
						<DrawnText
							as="h1"
							text={title}
							className={face}
							delay={350}
							onDrawn={onDrawn}
						/>
					)}
					<p className="welcome-after text-sm text-pretty text-muted-foreground">
						Your fitting room is ready. This is what it knows of you: tap a line
						to correct it, now or later in Settings.
					</p>
				</div>
				<ul className="welcome-after flex flex-col">
					{lines.map((l) => {
						const row = (
							<>
								<span className="caps w-24 shrink-0 text-muted-foreground">
									{l.label}
								</span>
								<span
									className={cn(
										"min-w-0 flex-1 text-sm break-words",
										l.value === null && "text-muted-foreground",
									)}
								>
									{l.value ?? NOT_SAID}
								</span>
							</>
						);
						const line =
							"flex min-h-11 w-full items-baseline gap-3 border-t border-foreground/10 py-3 text-left";
						return (
							<li key={l.label}>
								{l.part ? (
									<ButtonBase
										onClick={() => l.part && onCorrect(l.part)}
										className={cn(line, "group hover:bg-tile")}
									>
										{row}
										<span className="shrink-0 text-xs text-muted-foreground underline underline-offset-2 group-hover:text-foreground">
											{l.value === null ? "Say it" : "Correct"}
										</span>
									</ButtonBase>
								) : (
									<div className={line}>{row}</div>
								)}
							</li>
						);
					})}
				</ul>
			</section>
		</div>
	);
}
