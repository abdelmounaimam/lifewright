// Homes: to look at, kept, refused. A row says what decides: the rent with its charges, the surface, the
// place, how far, and how it fits what they asked. The filters live in the address.

import { plural } from "@lifewright/app/numbers";
import { Button, ButtonBase } from "@lifewright/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { EmptyState } from "@lifewright/ui/empty-state";
import { useLast } from "@lifewright/ui/hooks";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
} from "@lifewright/ui/input-group";
import { PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { RowList } from "@lifewright/ui/rows";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { StatusPill } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import {
	HouseIcon,
	ListFilterIcon,
	PlusIcon,
	SearchIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import type { HomeDetail, HomeRow } from "#/housing/contract";
import { siteOf } from "#/housing/engine/links";
import { finds } from "#/housing/engine/words";
import { duration } from "#/housing/text";

import { Photo, useTexts } from "./bits";
import { AddHomeSheet } from "./home-forms";
import { HomeSheet } from "./home-sheet";
import { fitWords } from "./words";

export const SORTS = {
	new: "Newest first",
	rent: "Lowest rent",
	surface: "Largest",
	near: "Nearest",
} as const;
export type Sort = keyof typeof SORTS;
export type HomesQuery = { q?: string; sort?: Sort; fit?: boolean };

const TABS = ["look", "kept", "refused"] as const;
type Tab = (typeof TABS)[number];
const tabOf = (h: HomeRow): Tab => h.decision ?? "look";

/** What is not said comes last, whatever the order. */
const by = (value: (h: HomeRow) => number | null) => (a: HomeRow, b: HomeRow) =>
	(value(a) ?? Number.POSITIVE_INFINITY) -
		(value(b) ?? Number.POSITIVE_INFINITY) || 0;
const ORDER: Record<Sort, ((a: HomeRow, b: HomeRow) => number) | null> = {
	new: null,
	rent: by((h) => h.cost.rentAll ?? h.facts.rent),
	surface: by((h) => (h.facts.surface === null ? null : -h.facts.surface)),
	near: by((h) => h.distanceKm),
};

/** Where a search looks. */
const saidOf = (h: HomeRow) => [
	h.name,
	h.pasted,
	h.facts.place,
	h.facts.address,
	...h.links.map((l) => l.site),
];

export function filterHomes(
	homes: readonly HomeRow[],
	{ q = "", sort = "new", fit }: HomesQuery,
) {
	const found = homes.filter((h) => {
		if (fit && h.fit.level === "misses") return false;
		return finds(saidOf(h), q);
	});
	const order = ORDER[sort];
	return order ? found.sort(order) : found;
}

export function HomesScreen({
	homes,
	home,
	dailyPlace,
	query,
	onQuery,
	onOpen,
	adding = false,
}: {
	homes: HomeRow[];
	/** the one that is open */
	home: HomeDetail | null;
	dailyPlace: string | null;
	query: HomesQuery;
	onQuery: (query: HomesQuery) => void;
	onOpen: (id: string | null) => void;
	/** arrived to add one */
	adding?: boolean;
}) {
	const [add, setAdd] = useState(adding);
	const [tab, setTab] = useScreenTab<Tab>("homes", TABS, "look");
	const shown = useLast(home);
	const found = filterHomes(homes, query);
	const count = (t: Tab) => homes.filter((h) => tabOf(h) === t).length;
	const label = (text: string, t: Tab) =>
		count(t) ? `${text} ${count(t)}` : text;
	return (
		<>
			<PageHeader
				title="Homes"
				description={homes.length ? plural(homes.length, "home") : undefined}
				actions={
					<Button size="sm" onClick={() => setAdd(true)}>
						<PlusIcon data-icon="inline-start" aria-hidden="true" />
						Add
					</Button>
				}
			/>
			<PageBody className="gap-4 lg:gap-4">
				{homes.length === 0 ? (
					<EmptyState
						icon={HouseIcon}
						title="No home yet"
						description="Paste a link, or a message about a home. Your assistant fills in what it says."
						action={
							<Button size="lg" className="px-5" onClick={() => setAdd(true)}>
								Add a home
							</Button>
						}
					/>
				) : (
					<ScreenTabs
						label="Homes"
						value={tab}
						onChange={setTab}
						tabs={[
							{ value: "look", label: label("To look at", "look") },
							{ value: "kept", label: label("Kept", "kept") },
							{ value: "refused", label: label("Refused", "refused") },
						]}
						className="gap-4"
					>
						<Filters query={query} onQuery={onQuery} />
						{TABS.map((t) => (
							<ScreenTabPanel key={t} value={t}>
								<HomeList
									homes={found.filter((h) => tabOf(h) === t)}
									open={home?.id ?? null}
									onOpen={onOpen}
									empty={
										count(t)
											? "Nothing matches your search."
											: t === "look"
												? "Every home has your answer."
												: t === "kept"
													? "The homes you want to follow come here."
													: "The homes you refuse come here, with your reason."
									}
								/>
							</ScreenTabPanel>
						))}
					</ScreenTabs>
				)}
			</PageBody>
			<AddHomeSheet
				open={add}
				onOpenChange={setAdd}
				onAdded={(show) => {
					setTab("look");
					if (show) onOpen(show);
				}}
			/>
			{shown ? (
				<HomeSheet
					// another home starts from its own content
					key={shown.id}
					home={home ?? shown}
					open={home !== null}
					dailyPlace={dailyPlace}
					onClose={() => onOpen(null)}
					onOpenHome={onOpen}
				/>
			) : null}
		</>
	);
}

function Filters({
	query,
	onQuery,
}: {
	query: HomesQuery;
	onQuery: (query: HomesQuery) => void;
}) {
	const { sort = "new", fit = false } = query;
	const on = Number(fit) + Number(sort !== "new");
	return (
		<div className="flex items-center gap-2">
			<InputGroup className="h-10 rounded-xl pointer-coarse:h-11 sm:max-w-80">
				<InputGroupAddon>
					<SearchIcon aria-hidden="true" />
				</InputGroupAddon>
				<InputGroupInput
					type="search"
					aria-label="Search your homes"
					placeholder="Search"
					value={query.q ?? ""}
					onChange={(e) => onQuery({ ...query, q: e.target.value })}
				/>
			</InputGroup>
			<DropdownMenu>
				<DropdownMenuTrigger
					aria-label={`Sort and filter${on ? `, ${on} on` : ""}`}
					className={cn(
						"inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 font-medium text-meta outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11",
						on
							? "bg-primary-soft text-primary dark:text-primary-strong"
							: "bg-secondary text-secondary-foreground hover:bg-muted",
					)}
				>
					<ListFilterIcon className="size-4" aria-hidden="true" />
					{fit ? "Fits" : sort === "new" ? "Sort" : SORTS[sort]}
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-60">
					<DropdownMenuGroup>
						<DropdownMenuCheckboxItem
							value="fit"
							checked={fit}
							onCheckedChange={(v) => onQuery({ ...query, fit: Boolean(v) })}
						>
							Hide what misses a criterion
						</DropdownMenuCheckboxItem>
					</DropdownMenuGroup>
					<DropdownMenuSeparator />
					<DropdownMenuGroup>
						<DropdownMenuLabel>Order</DropdownMenuLabel>
						<DropdownMenuRadioGroup
							value={sort}
							onValueChange={(v) => onQuery({ ...query, sort: v as Sort })}
						>
							{(Object.keys(SORTS) as Sort[]).map((s) => (
								<DropdownMenuRadioItem key={s} value={s}>
									{SORTS[s]}
								</DropdownMenuRadioItem>
							))}
						</DropdownMenuRadioGroup>
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}

function HomeList({
	homes,
	open,
	onOpen,
	empty,
}: {
	homes: HomeRow[];
	open: string | null;
	onOpen: (id: string) => void;
	empty: string;
}) {
	if (!homes.length)
		return (
			<p
				className={cn(
					SURFACE,
					"px-6 py-10 text-center text-body text-muted-foreground",
				)}
			>
				{empty}
			</p>
		);
	return (
		<div className={cn(SURFACE, "overflow-hidden")}>
			{/* the line starts at the text: 16 px, the 64 px photo, 12 px */}
			<RowList inset={92}>
				{homes.map((h) => (
					<li key={h.id}>
						<Row
							home={h}
							selected={h.id === open}
							onOpen={() => onOpen(h.id)}
						/>
					</li>
				))}
			</RowList>
		</div>
	);
}

/** "homes.example/ad/4821" */
const pageOf = (url: string) =>
	`${siteOf(url)}${new URL(url).pathname.replace(/\/$/, "")}`;

function Row({
	home: h,
	selected,
	onOpen,
}: {
	home: HomeRow;
	selected: boolean;
	onOpen: () => void;
}) {
	const t = useTexts();
	const rent = h.cost.rentAll ?? h.facts.rent;
	const fit = fitWords(h.fit);
	const far = h.way
		? duration(h.way.minutes)
		: h.distanceKm !== null
			? `${t.distance(h.distanceKm)} in a straight line`
			: null;
	const [{ url }] = h.links;
	const line = [
		// five links of one site are told apart by the end of their address
		h.unread && (url ? pageOf(url) : "A message, without a link"),
		h.facts.surface !== null && t.area(h.facts.surface),
		h.facts.place !== h.name && h.facts.place,
		far,
	].filter(Boolean);
	const state = h.unread
		? "Not read yet"
		: h.reason
			? h.reason
			: h.writtenOn.length
				? `You wrote on ${t.dayShort(h.writtenOn.at(-1) ?? "")}`
				: h.links.length > 1
					? `On ${plural(h.links.length, "site")}`
					: null;
	return (
		<ButtonBase
			type="button"
			onClick={onOpen}
			aria-haspopup="dialog"
			aria-current={selected || undefined}
			className={cn(
				"pressable flex min-h-22 w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/60",
				selected && "bg-primary-soft hover:bg-primary-soft",
			)}
		>
			<Photo src={h.facts.photos?.[0]} className="size-16" />
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="line-clamp-2 break-words font-medium text-body leading-snug">
					{h.name}
				</span>
				<span className="truncate text-meta text-muted-foreground">
					{line.join(" · ") || "Nothing else is known yet"}
				</span>
				{state || h.warning || h.maybeSame.length ? (
					<span className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
						{h.warning ? (
							<span className="flex items-center gap-1 text-negative">
								<TriangleAlertIcon className="size-3.5" aria-hidden="true" />
								Asks for money first
							</span>
						) : (
							<span className="truncate">
								{h.maybeSame.length ? "May be there twice" : state}
							</span>
						)}
					</span>
				) : null}
			</span>
			<span className="flex max-w-[40%] shrink-0 flex-col items-end gap-1">
				{h.unread ? null : rent === null ? (
					<span className="text-meta text-muted-foreground">Rent not said</span>
				) : (
					<>
						<span className="amount font-medium text-body">
							{t.money(rent)}
						</span>
						{h.cost.rentAll === null ? (
							<span className="text-caption text-muted-foreground">
								charges not said
							</span>
						) : null}
					</>
				)}
				{fit ? (
					<StatusPill size="sm" status={fit.status}>
						{fit.label}
					</StatusPill>
				) : null}
			</span>
		</ButtonBase>
	);
}
