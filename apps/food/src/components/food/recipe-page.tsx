// A recipe of the book (/recipes/<id>): its name and description, the per serving figures of the
// selected method, the method choice (a method their kitchen cannot cook stays selectable, to read it,
// and says what it needs), its times, "Cook for" (scales every quantity shown, never the per serving
// figures), the ingredients, the untracked extras on one line and the numbered steps, large enough to
// read on a phone propped in a kitchen. Under the steps, once they have cooked it: Keep or Not for me, and
// Delete for a recipe of their own. "Log a portion" floats above the tab bar like the Settings save
// bar, and opens the log sheet: meal, day, portions, method, and the totals of what will be logged.

import { useViewer } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { CARD_PAD, CARD_PAD_X, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { RowList } from "@lifewright/ui/rows";
import { Segmented } from "@lifewright/ui/segmented";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import {
	BookmarkIcon,
	MinusIcon,
	PlusIcon,
	ThumbsDownIcon,
	Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import type {
	Day,
	Equipment,
	Meal,
	RecipeMethodView,
	RecipeRating,
	RecipeView,
} from "#/food/contract";
import { NBSP, scaleNutrients } from "#/food/engine";
import { useFormat } from "#/lib/use-format";

import { useFood, useOffline, useWrite } from "./actions";
import {
	dayName,
	MacroColumns,
	MealPicker,
	mealWord,
	suggestion,
} from "./bits";
import { removeEntries } from "./ops";
import {
	COOK_FOR,
	defaultLogMeal,
	extrasLine,
	type LogFor,
	logDayOptions,
	logToast,
	missingEquipment,
	needsLine,
	PORTIONS,
	portionsText,
	quantityText,
	ratingToast,
	scaledQuantity,
	servingsText,
	timeLine,
} from "./recipe-logic";

/** A value between a minus and a plus (servings, portions): its text is read out as it changes. */
export function Stepper({
	label,
	value,
	text,
	min,
	max,
	step = 1,
	onChange,
	less,
	more,
}: {
	/** the group's name ("Cook for") */
	label: string;
	value: number;
	/** what is shown and said ("2 servings") */
	text: string;
	min: number;
	max: number;
	step?: number;
	onChange: (v: number) => void;
	/** the buttons' names ("Fewer servings", "More servings") */
	less: string;
	more: string;
}) {
	return (
		<div role="group" aria-label={label} className="flex items-center gap-1">
			<Button
				variant="secondary"
				size="icon-lg"
				className="size-11"
				aria-label={less}
				disabled={value <= min}
				onClick={() => onChange(Math.max(min, value - step))}
			>
				<MinusIcon aria-hidden="true" />
			</Button>
			<output
				aria-live="polite"
				className="amount min-w-24 text-center font-medium text-body"
			>
				{text}
			</output>
			<Button
				variant="secondary"
				size="icon-lg"
				className="size-11"
				aria-label={more}
				disabled={value >= max}
				onClick={() => onChange(Math.min(max, value + step))}
			>
				<PlusIcon aria-hidden="true" />
			</Button>
		</div>
	);
}

/** Energy, protein, carbs and fat of one serving: four figures in a row. */
function PerServing({ method }: { method: RecipeMethodView }) {
	const { energyUnit, fmtEnergy, fmtInt } = useFormat();
	const n = method.perServing;
	const figures: [string, string, string][] = [
		["Energy", fmtEnergy(n.kcal), energyUnit],
		["Protein", fmtInt(n.protein), "g"],
		["Carbs", fmtInt(n.carbs), "g"],
		["Fat", fmtInt(n.fat), "g"],
	];
	return (
		<section aria-label="Per serving" className={cn(SURFACE, CARD_PAD)}>
			<h2 className="text-meta text-muted-foreground">Per serving</h2>
			<dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-3 min-[380px]:grid-cols-4">
				{figures.map(([label, value, unit]) => (
					<div key={label} className="flex min-w-0 flex-col gap-0.5">
						<dt className="text-caption text-muted-foreground">{label}</dt>
						<dd className="amount font-semibold text-title">
							{value}
							<span className="font-medium text-meta text-muted-foreground">
								{NBSP}
								{unit}
							</span>
						</dd>
					</div>
				))}
			</dl>
		</section>
	);
}

function Ingredients({
	recipe,
	method,
	cookFor,
	onCookFor,
}: {
	recipe: RecipeView;
	method: RecipeMethodView;
	cookFor: number;
	onCookFor: (n: number) => void;
}) {
	const format = useFormat();
	const extras = extrasLine(recipe.extras);
	return (
		<section
			aria-label="Ingredients"
			className={cn(SURFACE, "overflow-hidden")}
		>
			<div
				className={cn(
					"flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-4 pb-2 sm:pt-5",
					CARD_PAD_X,
				)}
			>
				<h2 className="font-semibold text-body tracking-tight">Ingredients</h2>
				<div className="flex items-center gap-2">
					<span
						className="whitespace-nowrap text-meta text-muted-foreground"
						aria-hidden="true"
					>
						Cook for
					</span>
					<Stepper
						label="Cook for"
						value={cookFor}
						text={servingsText(cookFor)}
						min={COOK_FOR.min}
						max={COOK_FOR.max}
						onChange={onCookFor}
						less="Fewer servings"
						more="More servings"
					/>
				</div>
			</div>
			<RowList inset={16} insetSm={20}>
				{method.lines.map((l) => {
					const name = l.ingredient.label ?? l.food.aka ?? l.food.name;
					const q = scaledQuantity(
						l.ingredient.quantity,
						recipe.servings,
						cookFor,
					);
					return (
						<li
							key={l.ingredient.foodId}
							className="flex min-h-12 items-center justify-between gap-3 py-2.5 pr-4 pl-4 sm:pr-5 sm:pl-5"
						>
							<span className="flex min-w-0 flex-col">
								<span className="text-pretty text-body">{name}</span>
								{l.ingredient.note ? (
									<span className="text-meta text-muted-foreground">
										{l.ingredient.note}
									</span>
								) : null}
							</span>
							<span className="amount shrink-0 text-body">
								{quantityText(format, q, l.ingredient.unit)}
							</span>
						</li>
					);
				})}
			</RowList>
			{extras ? (
				<p
					className={cn(
						"border-border border-t py-3 text-pretty text-meta text-muted-foreground",
						CARD_PAD_X,
					)}
				>
					{extras}
				</p>
			) : (
				<div className="pb-1" />
			)}
		</section>
	);
}

function Steps({ steps }: { steps: string[] }) {
	return (
		<section aria-label="Steps" className={cn(SURFACE, CARD_PAD)}>
			<h2 className="font-semibold text-body tracking-tight">Steps</h2>
			<ol className="mt-3 flex flex-col gap-5">
				{steps.map((s, i) => (
					// the index is the key: steps are fixed text, in order
					<li key={i} className="flex gap-3">
						<span
							aria-hidden="true"
							className="amount grid size-8 shrink-0 place-items-center rounded-full bg-foreground/6 font-semibold text-body text-muted-foreground"
						>
							{i + 1}
						</span>
						<p className="pt-0.5 text-pretty text-[1.125rem] leading-relaxed">
							{s}
						</p>
					</li>
				))}
			</ol>
		</section>
	);
}

const RATINGS = [
	{ value: "keep", label: "Keep", icon: BookmarkIcon },
	{ value: "drop", label: "Not for me", icon: ThumbsDownIcon },
] as const;

/** Their word on the recipe: Keep is suggested first, Not for me never (it stays in the book). Pressing
 *  the one that is on takes it back. */
function Rating({ recipe }: { recipe: RecipeView }) {
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const rate = (rating: RecipeRating | null) => {
		const before = recipe.rating;
		void run(() => svc.rateRecipe({ recipeId: recipe.id, rating }), {
			success: ratingToast(recipe.name, rating),
			undo: () => svc.rateRecipe({ recipeId: recipe.id, rating: before }),
		});
	};
	return (
		<div
			role="group"
			aria-label="Your rating"
			className="flex flex-wrap gap-2 px-1"
		>
			{RATINGS.map(({ value, label, icon: Icon }) => (
				<Toggle
					key={value}
					pressed={recipe.rating === value}
					disabled={busy || offline}
					onPressedChange={(on) => rate(on ? value : null)}
					className="pressable inline-flex h-11 items-center gap-2 rounded-full bg-foreground/6 px-4 font-medium text-body outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
				>
					<Icon className="size-4" aria-hidden="true" />
					{label}
				</Toggle>
			))}
		</div>
	);
}

/** Takes one of their own recipes out of their book; what they logged from it stays. */
function DeleteOwn({ recipe }: { recipe: RecipeView }) {
	const svc = useFood();
	const offline = useOffline();
	const navigate = useNavigate();
	const { run, busy } = useWrite();
	return (
		<Button
			variant="quiet"
			size="lg"
			className="self-start text-destructive hover:bg-destructive/8 active:bg-destructive/10 dark:text-destructive"
			disabled={busy || offline}
			onClick={() =>
				void run(
					async () => {
						await svc.deleteRecipe(recipe.id);
						// to the book first: this page has nothing to read again
						await navigate({ to: "/recipes", replace: true });
					},
					{
						success: `Deleted ${recipe.name}`,
						undo: () => svc.restoreRecipe(recipe.id),
						undone: `${recipe.name} is back`,
					},
				)
			}
		>
			<Trash2Icon data-icon="inline-start" />
			Delete this recipe
		</Button>
	);
}

/** The one action, floating above the tab bar in the same glass (on a desktop, flush at the bottom of
 *  the content column), hidden while the keyboard is up. */
function LogBar({ onLog }: { onLog: () => void }) {
	return (
		<>
			{/* room under the last step for the bar */}
			<div aria-hidden="true" className="h-20 lg:h-16" />
			<section
				aria-label="Log"
				className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar-space)+0.5rem)] z-30 px-4 kb:hidden lg:bottom-0 lg:left-[var(--sidebar-w)] lg:px-0 print:hidden"
			>
				<div className="glass pointer-events-auto mx-auto flex max-w-md items-center rounded-full p-2 shadow-[var(--shadow-pop)] ring-1 ring-border lg:max-w-none lg:justify-end lg:rounded-none lg:border-border lg:border-t lg:px-10 lg:shadow-none lg:ring-0">
					<Button
						type="button"
						className="h-11 flex-1 lg:flex-none lg:px-6"
						onClick={onLog}
					>
						Log a portion
					</Button>
				</div>
			</section>
		</>
	);
}

export function RecipePage({
	recipe,
	equipment,
	today,
	logFor,
}: {
	recipe: RecipeView;
	/** their kitchen, to say what a method misses; null when Settings did not load */
	equipment: Equipment[] | null;
	today: Day;
	/** the meal and day the add sheet was opened for */
	logFor: LogFor;
}) {
	const [methodId, setMethodId] = useState(recipe.methodId);
	const [cookFor, setCookFor] = useState(recipe.servings);
	const [logging, setLogging] = useState(false);
	const method =
		recipe.methods.find((m) => m.id === methodId) ?? recipe.methods[0];
	if (!method) return null;
	return (
		<>
			<PageHeader
				// a long French name wraps to two lines rather than being cut
				title={
					<span className="line-clamp-2 whitespace-normal text-balance">
						{recipe.name}
					</span>
				}
				back
				backLabel="Back to Recipes"
				settings={false}
				description={recipe.description ?? undefined}
			/>
			<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-start lg:gap-5">
				<div className="flex min-w-0 flex-col gap-4 lg:gap-5">
					<PerServing method={method} />
					<div className="flex flex-col gap-2 px-1">
						{recipe.methods.length > 1 ? (
							<Segmented
								name="method"
								label="Method"
								value={method.id}
								onChange={setMethodId}
								options={recipe.methods.map((m) => ({
									value: m.id,
									label: m.label,
								}))}
							/>
						) : (
							<p className="font-medium text-body">{method.label}</p>
						)}
						<p className="amount text-meta text-muted-foreground">
							{timeLine(method)}
						</p>
						{method.canCook ? null : (
							<p className="text-meta text-muted-foreground">
								{needsLine(missingEquipment(method.equipment, equipment))}
							</p>
						)}
					</div>
					<Ingredients
						recipe={recipe}
						method={method}
						cookFor={cookFor}
						onCookFor={setCookFor}
					/>
				</div>
				<div className="flex min-w-0 flex-col gap-4 lg:gap-5">
					<Steps steps={method.steps} />
					<Rating recipe={recipe} />
					{recipe.own ? <DeleteOwn recipe={recipe} /> : null}
				</div>
			</div>
			<LogBar onLog={() => setLogging(true)} />
			<LogSheet
				open={logging}
				onClose={() => setLogging(false)}
				recipe={recipe}
				methodId={method.id}
				today={today}
				logFor={logFor}
			/>
		</>
	);
}

// ------------------------------------------------------------------ the log sheet

function LogSheet({
	open,
	onClose,
	recipe,
	methodId,
	today,
	logFor,
}: {
	open: boolean;
	onClose: () => void;
	recipe: RecipeView;
	/** the method selected on the page */
	methodId: string;
	today: Day;
	logFor: LogFor;
}) {
	const format = useFormat();
	const { fmtEnergy, fmtKcal, energyUnit, fmtGrams } = format;
	const { timeZone } = useViewer();
	const svc = useFood();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const days = logDayOptions(today, logFor.day);
	const start = () => ({
		meal: defaultLogMeal(recipe.meals, suggestion(timeZone).meal, logFor.meal),
		day: logFor.day && days.includes(logFor.day) ? logFor.day : today,
		portions: 1,
		methodId,
	});
	const [f, setF] = useState(start);
	// each opening starts on the page's method and the defaults (the last one stays shown while it slides away)
	const [wasOpen, setWasOpen] = useState(open);
	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) setF(start());
	}
	const method =
		recipe.methods.find((m) => m.id === f.methodId) ?? recipe.methods[0];
	const totals = method
		? scaleNutrients(method.perServing, f.portions)
		: { kcal: 0, protein: 0, carbs: 0, fat: 0 };
	const log = async () => {
		if (!method) return;
		const { meal, day, portions } = f;
		onClose();
		await run(
			() =>
				svc.logRecipe({
					recipeId: recipe.id,
					methodId: method.id,
					day,
					meal,
					portions,
				}),
			{
				success: logToast(format, portions, recipe.name, mealWord(meal)),
				undo: (r) => removeEntries(svc, r),
				undone: `Removed ${recipe.name} from ${mealWord(meal)}`,
			},
		);
	};
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={(o) => {
				if (!o) onClose();
			}}
			title="Log a portion"
			description={recipe.name}
			footer={
				<Button
					size="lg"
					className="h-11 w-full"
					disabled={busy || offline || !method}
					onClick={() => void log()}
				>
					{offline ? "Offline" : "Log"}
				</Button>
			}
		>
			<div className="flex flex-col gap-5">
				<div className="flex flex-col gap-1.5">
					<p className="font-medium text-body">Meal</p>
					<MealPicker
						value={f.meal}
						onChange={(meal: Meal) => setF((x) => ({ ...x, meal }))}
						name="recipe-meal"
					/>
				</div>
				<div className="flex flex-col gap-1.5">
					<p className="font-medium text-body">Day</p>
					<Segmented
						name="recipe-day"
						label="Day"
						value={f.day}
						onChange={(day) => setF((x) => ({ ...x, day }))}
						options={days.map((d) => ({
							value: d,
							label: dayName(format, d, today),
						}))}
					/>
				</div>
				<div className="flex items-center justify-between gap-3">
					<p className="font-medium text-body">Portions</p>
					<Stepper
						label="Portions"
						value={f.portions}
						text={portionsText(format, f.portions)}
						min={PORTIONS.min}
						max={PORTIONS.max}
						step={PORTIONS.step}
						onChange={(portions) => setF((x) => ({ ...x, portions }))}
						less="Fewer portions"
						more="More portions"
					/>
				</div>
				{recipe.methods.length > 1 ? (
					<div className="flex flex-col gap-1.5">
						<p className="font-medium text-body">Method</p>
						<Segmented
							name="recipe-method"
							label="Method"
							value={f.methodId}
							onChange={(id) => setF((x) => ({ ...x, methodId: id }))}
							options={recipe.methods.map((m) => ({
								value: m.id,
								label: m.label,
							}))}
						/>
					</div>
				) : null}
				<section
					aria-label="What will be logged"
					className="flex flex-col gap-2 rounded-xl bg-muted/60 p-3"
				>
					<p className="amount font-semibold text-title">
						{fmtEnergy(totals.kcal)}
						<span className="font-medium text-body text-muted-foreground">
							{NBSP}
							{energyUnit}
						</span>
					</p>
					<MacroColumns n={totals} />
					<p className="sr-only" aria-live="polite">
						{`${fmtKcal(totals.kcal)}, ${fmtGrams(totals.protein)} protein`}
					</p>
				</section>
			</div>
		</ResponsiveSheet>
	);
}
