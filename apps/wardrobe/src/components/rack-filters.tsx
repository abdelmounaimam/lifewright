import { Button } from "@lifewright/ui/button";
import { Checkbox } from "@lifewright/ui/checkbox";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { Input } from "@lifewright/ui/input";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import type { ReactNode, RefObject } from "react";

import {
	CheckIcon,
	ChevronDownIcon,
	CloseIcon,
	FiltersIcon,
	SearchIcon,
} from "#/components/icons";
import {
	activeCount,
	type Family,
	type Filters,
	NO_FILTERS,
	SORTS,
} from "#/lib/contract";
import { FAMILY_LABEL, FAMILY_SWATCH, SORT_LABEL } from "#/lib/filters";
import { useFormat } from "#/lib/format";

type SetFilters = (update: (f: Filters) => Filters) => void;

const toggle = <T,>(list: T[], value: T) =>
	list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

/*
 * The fitting room's chip rail: one horizontal row holds the Filters button, what is owned or to buy, the
 * style and one removable chip per active filter. It stays under the page header on scroll.
 * Every chip is a small button of the library; CHIP only keeps them from shrinking in the scrolling row.
 */
export const CHIP = "shrink-0";

/**
 * The search box: brand, name, colour (accents or not). Escape or × clears it.
 * `onDone`: Enter, or Escape on an empty box (the phone rail closes the field); `onBlur` when it loses the focus.
 * `clearable={false}` leaves the × to the caller (the phone rail has its own button).
 */
export function SearchField({
	filters,
	setFilters,
	inputRef,
	className,
	clearable = true,
	onDone,
	onBlur,
}: {
	filters: Filters;
	setFilters: SetFilters;
	inputRef?: RefObject<HTMLInputElement | null>;
	className?: string;
	clearable?: boolean;
	onDone?: () => void;
	onBlur?: () => void;
}) {
	return (
		<div className={cn("relative flex min-w-0 items-center", className)}>
			<SearchIcon
				aria-hidden
				className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
			/>
			<Input
				ref={inputRef}
				type="search"
				aria-label="Search the rack"
				value={filters.q}
				onChange={(e) => {
					const q = e.target.value;
					setFilters((f) => ({ ...f, q }));
				}}
				onKeyDown={(e) => {
					if (e.key === "Escape" && filters.q) {
						e.preventDefault();
						setFilters((f) => ({ ...f, q: "" }));
					} else if (e.key === "Escape" || e.key === "Enter") {
						if (!onDone) return;
						e.preventDefault();
						onDone();
					}
				}}
				onBlur={onBlur}
				placeholder="Brand, name, colour…"
				enterKeyHint="search"
				autoComplete="off"
				className={cn(
					"pl-8 [&::-webkit-search-cancel-button]:hidden",
					clearable && filters.q && "pr-10",
				)}
			/>
			{clearable && filters.q && (
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label="Clear the search"
					onClick={(e) => {
						e.preventDefault();
						setFilters((f) => ({ ...f, q: "" }));
						inputRef?.current?.focus();
					}}
					className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground pointer-coarse:size-9"
				>
					<CloseIcon className="size-4" />
				</Button>
			)}
		</div>
	);
}

/** The "Filters · 2" button that opens the sheet. */
export function FiltersChip({
	filters,
	onOpen,
}: {
	filters: Filters;
	onOpen: () => void;
}) {
	const count = activeCount(filters);
	return (
		<Button size="sm" onClick={onOpen} aria-haspopup="dialog" className={CHIP}>
			<FiltersIcon className="size-4" />
			Filters
			{count > 0 && <span className="tabular-nums">· {count}</span>}
		</Button>
	);
}

/**
 * A chip that opens a short menu of choices (owned or to buy, the style). An outline while it shows the
 * person's default, the secondary fill once they changed it.
 */
export function ChoiceChip<T extends string>({
	head,
	value,
	options,
	onChange,
	chipLabel,
	isDefault,
	spoken,
}: {
	head: string;
	value: T;
	options: { value: T; label: string; hint?: string }[];
	onChange: (v: T) => void;
	chipLabel: string;
	isDefault: boolean;
	/** What a screen reader hears after the head, when the chip shows a shorter label (the phone's "Style"). */
	spoken?: string;
}) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={`${head}: ${spoken ?? chipLabel}`}
				render={
					<Button
						size="sm"
						variant={isDefault ? "outline" : "secondary"}
						className={cn(CHIP, "pr-2")}
					/>
				}
			>
				{chipLabel}
				<ChevronDownIcon className="size-3.5" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" sideOffset={4} className="w-[220px]">
				<DropdownMenuGroup>
					<DropdownMenuLabel>{head}</DropdownMenuLabel>
					<DropdownMenuRadioGroup
						value={value}
						onValueChange={(v) => {
							const picked = options.find((o) => o.value === v);
							if (picked) onChange(picked.value);
						}}
					>
						{options.map((o) => (
							<DropdownMenuRadioItem key={o.value} value={o.value}>
								<span className="flex-1">{o.label}</span>
								{o.hint && (
									<span className="text-xs text-muted-foreground">
										{o.hint}
									</span>
								)}
							</DropdownMenuRadioItem>
						))}
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The active filters as removable chips (tap to remove), then "Clear all". Nothing when no filter is on. */
export function ActiveFilterChips({
	filters,
	setFilters,
}: {
	filters: Filters;
	setFilters: SetFilters;
}) {
	const { money } = useFormat();
	const chips: {
		key: string;
		label: string;
		remove: (f: Filters) => Filters;
	}[] = [
		...filters.brands.map((b) => ({
			key: `b:${b}`,
			label: b,
			remove: (f: Filters) => ({
				...f,
				brands: f.brands.filter((x) => x !== b),
			}),
		})),
		...filters.families.map((c) => ({
			key: `c:${c}`,
			label: FAMILY_LABEL[c],
			remove: (f: Filters) => ({
				...f,
				families: f.families.filter((x) => x !== c),
			}),
		})),
		...(filters.maxPrice !== null
			? [
					{
						key: "p",
						label: `Under ${money(filters.maxPrice)}`,
						remove: (f: Filters) => ({ ...f, maxPrice: null }),
					},
				]
			: []),
		...(filters.unused
			? [
					{
						key: "u",
						label: "In no outfit yet",
						remove: (f: Filters) => ({ ...f, unused: false }),
					},
				]
			: []),
		...(filters.inSize
			? [
					{
						key: "m",
						label: "In my size",
						remove: (f: Filters) => ({ ...f, inSize: false }),
					},
				]
			: []),
	];
	if (chips.length === 0) return null;
	return (
		<>
			{chips.map((c) => (
				<Button
					key={c.key}
					size="sm"
					variant="secondary"
					onClick={() => setFilters(c.remove)}
					aria-label={`Remove the filter ${c.label}`}
					className={cn(CHIP, "pr-2")}
				>
					{c.label}
					<CloseIcon className="size-3.5" />
				</Button>
			))}
			<Button
				size="sm"
				variant="link"
				onClick={() =>
					setFilters((f) => ({ ...NO_FILTERS, q: f.q, sort: f.sort }))
				}
				className={cn(CHIP, "px-1 text-muted-foreground")}
			>
				Clear all
			</Button>
		</>
	);
}

/** Stand-ins for the rail's chips while the rack loads: same height, so nothing below moves. */
export function RailSkeleton() {
	const chip = "h-7 shrink-0 rounded-full pointer-coarse:h-10";
	return (
		<>
			<span aria-hidden className={cn(chip, "w-[88px] bg-primary/80")} />
			<span aria-hidden className={cn(chip, "w-[76px] border border-border")} />
			<span aria-hidden className={cn(chip, "w-[88px] border border-border")} />
		</>
	);
}

/** A check box row: the whole row is the box (its name is the row's text, the count included). */
function CheckRow({
	checked,
	disabled,
	onChange,
	children,
	count,
}: {
	checked: boolean;
	disabled?: boolean;
	onChange: () => void;
	children: ReactNode;
	count?: number;
}) {
	return (
		<Checkbox
			checked={checked}
			disabled={disabled}
			onCheckedChange={() => onChange()}
			className="group/check flex min-h-10 w-full items-center gap-3 rounded-md px-1 py-2 text-left text-sm transition outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-disabled:opacity-35 data-disabled:hover:bg-transparent"
		>
			<span
				className={cn(
					"flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border border-input bg-background",
					checked && "border-primary bg-primary text-primary-foreground",
				)}
			>
				{checked && <CheckIcon className="size-3" strokeWidth={2.5} />}
			</span>
			<span className="min-w-0 flex-1 truncate">{children}</span>
			{count !== undefined && (
				<span className="text-xs text-muted-foreground tabular-nums">
					{count}
				</span>
			)}
		</Checkbox>
	);
}

interface FilterPanelProps {
	filters: Filters;
	setFilters: SetFilters;
	brands: { brand: string; count: number }[];
	families: { family: Family; count: number }[];
	/** the prices of the slot, to propose three limits; null when none is known */
	prices: { min: number; max: number } | null;
	results: number;
	slotLabel: string;
}

/**
 * The filter panel: sort, brand, colour, price and availability, with live counts for the current slot.  A bottom drawer on a phone (drag it down to close), a panel on the right on a desktop.
 */
export function FilterSheet({
	open,
	onOpenChange,
	...panel
}: FilterPanelProps & {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const { setFilters, results } = panel;
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Filters"
			description={`${panel.slotLabel}: what you pick here stays on when you change slot.`}
			footer={
				<SheetActions
					secondary={
						<Button
							variant="outline"
							size="lg"
							className="h-11 px-5"
							onClick={() => setFilters((f) => ({ ...NO_FILTERS, q: f.q }))}
						>
							Clear
						</Button>
					}
					primary={
						<Button
							size="lg"
							className="h-11 tabular-nums"
							onClick={() => onOpenChange(false)}
						>
							Show {results} piece{results === 1 ? "" : "s"}
						</Button>
					}
				/>
			}
		>
			<FilterPanel {...panel} />
		</ResponsiveSheet>
	);
}

const SORT_OPTIONS = SORTS.map((s) => ({ value: s, label: SORT_LABEL[s] }));

/** Up to three limits worth a tap between the cheapest and the dearest: round numbers, whatever the currency. */
export function priceCaps(prices: { min: number; max: number } | null) {
	if (!prices || prices.max <= prices.min) return [];
	const round = (n: number) => {
		const step = 10 ** Math.floor(Math.log10(n));
		return (Math.ceil((n / step) * 2) / 2) * step;
	};
	const span = prices.max - prices.min;
	const caps = [0.2, 0.45, 0.7].map((at) => round(prices.min + span * at));
	return [...new Set(caps)].filter((c) => c < prices.max);
}

/** The panel's filters, inside the sheet. */
function FilterPanel({
	filters,
	setFilters,
	prices,
	...facets
}: FilterPanelProps) {
	const { money } = useFormat();
	const brands = [...facets.brands].sort(
		(a, b) => b.count - a.count || a.brand.localeCompare(b.brand),
	);
	const families = facets.families.filter(
		(f) => f.count > 0 || filters.families.includes(f.family),
	);
	const caps = priceCaps(prices);
	if (filters.maxPrice !== null && !caps.includes(filters.maxPrice))
		caps.unshift(filters.maxPrice);

	return (
		<div className="flex flex-col gap-7 pb-2">
			<section className="flex flex-col gap-2">
				<h3 className="caps">Sort by</h3>
				<Segmented
					label="Sort by"
					size="sm"
					value={filters.sort}
					options={SORT_OPTIONS}
					onChange={(v) => setFilters((f) => ({ ...f, sort: v }))}
				/>
			</section>

			{brands.length > 1 && (
				<section className="flex flex-col gap-1">
					<h3 className="caps mb-1">Brand</h3>
					{brands.map(({ brand, count: n }) => (
						<CheckRow
							key={brand}
							checked={filters.brands.includes(brand)}
							disabled={n === 0 && !filters.brands.includes(brand)}
							onChange={() =>
								setFilters((f) => ({ ...f, brands: toggle(f.brands, brand) }))
							}
							count={n}
						>
							{brand}
						</CheckRow>
					))}
				</section>
			)}

			{families.length > 0 && (
				<section className="flex flex-col gap-2">
					<h3 className="caps">Colour</h3>
					<div className="grid grid-cols-3 gap-2">
						{families.map(({ family: fam, count: n }) => {
							const on = filters.families.includes(fam);
							return (
								<Toggle
									key={fam}
									pressed={on}
									onPressedChange={() =>
										setFilters((f) => ({
											...f,
											families: toggle(f.families, fam),
										}))
									}
									className={cn(
										"flex flex-col items-start gap-2 rounded-lg p-2 text-left ring-inset transition outline-none focus-visible:ring-2 focus-visible:ring-ring",
										on
											? "ring-2 ring-primary"
											: "ring-1 ring-border hover:bg-muted",
									)}
								>
									<span
										className="block h-7 w-full rounded-md ring-1 ring-foreground/10 ring-inset"
										style={{ background: FAMILY_SWATCH[fam] }}
									/>
									<span className="flex w-full items-baseline justify-between gap-1">
										<span className="caps truncate">{FAMILY_LABEL[fam]}</span>
										<span className="text-xs text-muted-foreground tabular-nums">
											{n}
										</span>
									</span>
								</Toggle>
							);
						})}
					</div>
				</section>
			)}

			{caps.length > 0 && (
				<section className="flex flex-col gap-2">
					<h3 className="caps">Price</h3>
					<Segmented
						label="Price"
						size="sm"
						value={String(filters.maxPrice ?? "any")}
						options={[
							{ value: "any", label: "Any" },
							...caps.map((p) => ({
								value: String(p),
								label: `< ${money(p)}`,
							})),
						]}
						onChange={(v) =>
							setFilters((f) => ({
								...f,
								maxPrice: v === "any" ? null : Number(v),
							}))
						}
					/>
				</section>
			)}

			<section className="flex flex-col gap-1">
				<h3 className="caps mb-1">Availability</h3>
				<CheckRow
					checked={filters.unused}
					onChange={() => setFilters((f) => ({ ...f, unused: !f.unused }))}
				>
					In no outfit yet
				</CheckRow>
				<CheckRow
					checked={filters.inSize}
					onChange={() => setFilters((f) => ({ ...f, inSize: !f.inSize }))}
				>
					In stock in my size
				</CheckRow>
			</section>
		</div>
	);
}
