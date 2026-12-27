// Activity (/transactions): every movement, grouped by day under sticky day headers, with search,
// filters (envelope, category, account, period, amount, "to review") and loading more as you scroll
// (cursor). Only the search field stays pinned under the page header; the filter chips scroll away and
// fold into a filter button at the end of the field. "To review" is a flat list, the date on each row.
// A row opens its detail: a side panel from 1280 px, a sheet below (at 1024 px a fixed panel would
// crush the list). Pending lines keep a muted amount with "Pending" under it, transfers between your
// own accounts are dimmed, lines to review a dot.

import { addDays } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import { errorText } from "@lifewright/app/screen";
import { pageScroller } from "@lifewright/ui/app-shell";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { EmptyState } from "@lifewright/ui/empty-state";
import { searchFieldClass } from "@lifewright/ui/form";
import { useMedia } from "@lifewright/ui/hooks";
import { InputBase } from "@lifewright/ui/input";
import { PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { RowList } from "@lifewright/ui/rows";
import { Spinner } from "@lifewright/ui/spinner";
import { cn } from "@lifewright/ui/utils";
import { useRouterState } from "@tanstack/react-router";
import {
	ChevronLeftIcon,
	InboxIcon,
	ListFilterIcon,
	ReceiptTextIcon,
	PlusIcon,
	SearchIcon,
	XIcon,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import { pocketOf } from "#/bank/pockets";
import type {
	AccountRow,
	TransactionPage,
	TransactionQuery,
	TxRow,
} from "#/finance/contract";
import { actions } from "#/lib/actions";
import { categoryLabel, ENVELOPE_BY_ID, envelopeLabel } from "#/lib/categories";
import { type MoneyFormat } from "#/lib/money";
import { useShown } from "#/lib/shown";
import { useFormat } from "#/lib/use-format";
import { getMonth } from "#/server/finance/api.functions";

import { EnvelopeGlyph } from "../icons";
import { Money } from "../ui";
import { activeFilters, FiltersSheet } from "./filters-sheet";
import { LineSheet } from "./line-sheet";
import { needsReview, TxDetail, useTxDetailState } from "./tx-detail";

/** The search bar is pinned right under the sticky page header (its height: the safe area, 4 rem and
 *  its hairline; 5 rem from 1024 px). */
const UNDER_HEADER =
	"top-[calc(4rem+1px+env(safe-area-inset-top))] lg:top-[calc(5rem+1px)]";
/** Day headers stick under the search bar: the header plus the bar's measured height (--bar-h). */
const UNDER_BAR =
	"top-[calc(4rem+1px+env(safe-area-inset-top)+var(--bar-h,0px))] lg:top-[calc(5rem+1px+var(--bar-h,0px))]";

/** A row's day in the flat "To review" list: "Today", "Yesterday", else "16 Nov". */
function shortDay(day: string, today: string, { formatDay }: MoneyFormat) {
	if (day === today) return "Today";
	if (day === addDays(today, -1)) return "Yesterday";
	return formatDay(day, day.slice(0, 4) !== today.slice(0, 4));
}

/** The other side of a transfer between the person's own accounts, by its short name ("Trip" in "Pocket EUR
 *  Trip", "Main" for "Main · EUR"), or null when no account name is in the bank's label. */
function transferOther(t: TxRow, accounts: AccountRow[]) {
	// a Revolut Pocket move names the pocket by an id only: the pocket derived from it has the person's name for it
	const pocket = pocketOf(t, accounts);
	if (pocket) {
		const a = accounts.find((x) => x.id === pocket);
		return a ? shortName(a) : null;
	}
	const label = ` ${t.merchant.toLowerCase()} `;
	for (const a of accounts) {
		if (a.id === t.accountId) continue;
		const short = a.name.split(/\s*[·(,]\s*/u)[0]?.trim();
		if (short && label.includes(` ${short.toLowerCase()} `)) return short;
	}
	return null;
}

/** An account's short name: "Main" for "Main · EUR", "Trip" for "Trip (pocket)". */
const shortName = (a: AccountRow) =>
	a.name.split(/\s*[·(,]\s*/u)[0]?.trim() || a.name;

/** A list line: one transaction, or the two sides of a move between their own accounts folded into one. */
type Entry = { kind: "tx"; t: TxRow } | { kind: "move"; out: TxRow; in: TxRow };

/**
 * Folds each move between their own accounts that shows both sides on the same day ("Pocket EUR Trip
 * −25" on Main, "EUR Main +25" on the pocket) into one entry, at the place of its first side. A side
 * alone (the other filtered out, or not booked yet) stays a plain row. Presentation only: both lines
 * stay in the data and the detail opens on the side that left.
 */
function foldTransfers(items: TxRow[]): Entry[] {
	const used = new Set<string>();
	const out: Entry[] = [];
	for (const t of items) {
		if (used.has(t.id)) continue;
		const other = t.internalTransfer
			? items.find(
					(u) =>
						!used.has(u.id) &&
						u.id !== t.id &&
						u.internalTransfer &&
						u.bookingDate === t.bookingDate &&
						u.accountId !== t.accountId &&
						u.currency === t.currency &&
						u.amountCents === -t.amountCents,
				)
			: undefined;
		if (other && t.amountCents !== 0) {
			used.add(t.id);
			used.add(other.id);
			const [a, b] = t.amountCents < 0 ? [t, other] : [other, t];
			out.push({ kind: "move", out: a, in: b });
		} else out.push({ kind: "tx", t });
	}
	return out;
}

/** The line under a row's name: the envelope as Month names it (the three fixed ones are "Fixed
 *  charges"; the fine category is in the sheet), "To Trip" for a transfer. */
function rowKind(t: TxRow, accounts: AccountRow[], loan: string | null) {
	if (t.internalTransfer) {
		const other = transferOther(t, accounts);
		if (!other) return "Between your accounts";
		return t.amountCents > 0 ? `From ${other}` : `To ${other}`;
	}
	if (t.isDebtRepayment && loan) return `To ${loan}`;
	if (!t.envelope) return categoryLabel(t.category);
	return ENVELOPE_BY_ID[t.envelope]?.kind === "fixed"
		? "Fixed charges"
		: envelopeLabel(t.envelope);
}

function TxRowItem({
	t,
	selected,
	onOpen,
	accountName,
	kind: kindLabel,
	day,
}: {
	t: TxRow;
	selected: boolean;
	onOpen: () => void;
	accountName: string | null;
	/** the envelope (or transfer) line under the name */
	kind: string;
	/** the flat "To review" list: the date leads the line under the name, and no dot (every row is to
	 *  review there, the list says it once) */
	day?: string;
}) {
	const { loan } = useShown();
	const income = t.amountCents > 0;
	const review = !day && needsReview(t);
	const pending = t.status === "pending";
	// one muted line under the name, cut once at its end: the envelope it counts in, then the flags,
	// the account (a transfer's line already names both sides) and the note. "Pending" goes under the
	// amount
	const line = [
		day ?? kindLabel,
		// the flat list leads with the day: the loan is said here instead
		day && loan && t.isDebtRepayment ? `to ${loan}` : null,
		t.exceptional ? "one-off" : null,
		t.internalTransfer ? null : accountName,
		t.note,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<li>
			<ButtonBase
				type="button"
				onClick={onOpen}
				aria-current={selected || undefined}
				className={cn(
					"pressable flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/60",
					selected && "bg-primary-soft hover:bg-primary-soft",
				)}
			>
				{/* a transfer between their own accounts: dimmed glyph and muted text, never the text faded
				    under 4.5:1 */}
				<span className="relative shrink-0">
					<EnvelopeGlyph
						category={t.category}
						className={cn("size-9", t.internalTransfer && "opacity-50")}
					/>
					{review ? (
						<span className="-top-0.5 -right-0.5 absolute size-2.5 rounded-full bg-caution-dot ring-2 ring-card">
							<span className="sr-only">To review</span>
						</span>
					) : null}
				</span>
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					{/* a long name takes a second line before it is cut */}
					{/* type scale classes stay out of cn(): tailwind-merge takes text-body for a colour */}
					<span
						className={`line-clamp-2 min-w-0 break-words font-medium text-body leading-snug ${t.internalTransfer ? "text-muted-foreground" : ""}`}
					>
						{t.merchant}
					</span>
					<span className="min-w-0 truncate text-meta text-muted-foreground">
						{line}
					</span>
				</span>
				{/* not booked yet: the amount is muted until the bank settles it, and says so under it */}
				<span className="flex shrink-0 flex-col items-end gap-0.5">
					<span className="font-medium text-body">
						<Money
							cents={t.amountCents}
							currency={t.currency}
							signed={income}
							tone={
								pending || t.internalTransfer
									? "muted"
									: income
										? "positive"
										: "neutral"
							}
						/>
					</span>
					{pending ? (
						<span className="text-meta text-muted-foreground">Pending</span>
					) : null}
				</span>
			</ButtonBase>
		</li>
	);
}

/**
 * A move between their own accounts, both sides in one muted row: "Moved to Trip", "From Main" under
 * it, the amount with no sign (nothing left them). It opens the side that left.
 */
function MoveRowItem({
	out,
	into,
	accounts,
	selected,
	onOpen,
}: {
	out: TxRow;
	into: TxRow;
	accounts: AccountRow[];
	selected: boolean;
	onOpen: () => void;
}) {
	const from = accounts.find((a) => a.id === out.accountId);
	const to = accounts.find((a) => a.id === into.accountId);
	const toName = to ? shortName(to) : transferOther(out, accounts);
	const fromName = from ? shortName(from) : transferOther(into, accounts);
	const pending = out.status === "pending" || into.status === "pending";
	return (
		<li>
			<ButtonBase
				type="button"
				onClick={onOpen}
				aria-current={selected || undefined}
				className={cn(
					"pressable flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/60",
					selected && "bg-primary-soft hover:bg-primary-soft",
				)}
			>
				<EnvelopeGlyph category={out.category} className="size-9 opacity-50" />
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="line-clamp-2 min-w-0 break-words font-medium text-body text-muted-foreground leading-snug">
						{toName ? `Moved to ${toName}` : "Moved between your accounts"}
					</span>
					{fromName ? (
						<span className="min-w-0 truncate text-meta text-muted-foreground">
							From {fromName}
						</span>
					) : null}
				</span>
				<span className="flex shrink-0 flex-col items-end gap-0.5">
					<span className="font-medium text-body">
						<Money
							cents={into.amountCents}
							currency={into.currency}
							tone="muted"
						/>
					</span>
					{pending ? (
						<span className="text-meta text-muted-foreground">Pending</span>
					) : null}
				</span>
			</ButtonBase>
		</li>
	);
}

/** The "To review" list: this pay period's lines first, then the older ones under a small "Older"
 *  header (Month and the chip count this period only). */
function ReviewList({
	items,
	periodStart,
	row,
}: {
	items: TxRow[];
	periodStart: string | null;
	row: (t: TxRow) => React.ReactNode;
}) {
	const recent = periodStart
		? items.filter((t) => t.bookingDate >= periodStart)
		: items;
	const older = periodStart
		? items.filter((t) => t.bookingDate < periodStart)
		: [];
	return (
		<>
			{recent.length ? (
				<RowList className="pt-1">{recent.map(row)}</RowList>
			) : null}
			{older.length ? (
				<section aria-labelledby="review-older">
					<h2
						id="review-older"
						className="flex h-10 items-end px-4 pb-2 font-medium text-meta text-muted-foreground"
					>
						Older
					</h2>
					<RowList>{older.map(row)}</RowList>
				</section>
			) : null}
		</>
	);
}

export function ActivityScreen({
	page,
	query,
	accounts,
	today,
	onQuery,
}: {
	page: TransactionPage;
	query: TransactionQuery;
	accounts: AccountRow[];
	today: string;
	onQuery: (q: TransactionQuery) => void;
}) {
	const format = useFormat();
	const { loan, mealVouchers } = useShown();
	const cameFrom = useRouterState({
		select: (st) => (st.location.state as { from?: string } | undefined)?.from,
	});
	// the side panel needs room next to the list: xl (1280 px) and wider; below, the sheet
	const desktop = useMedia("(min-width: 1280px)");
	const roomy = useMedia("(min-width: 640px)");
	const queryKey = JSON.stringify({ ...query, cursor: undefined });
	const [items, setItems] = useState(page.items);
	const [cursor, setCursor] = useState(page.nextCursor);
	const [loadingMore, setLoadingMore] = useState(false);
	const [moreError, setMoreError] = useState<string | null>(null);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [filtersOpen, setFiltersOpen] = useState(false);
	const [writing, setWriting] = useState(false);
	const [search, setSearch] = useState(query.q ?? "");
	const lastKey = useRef(queryKey);
	// The pay period Month shows (its first day): the "To review" chip counts the lines of this period
	// only, the same scope as Month's "1 to sort"; older ones sit under "Older" in the list. Read once.
	const [periodStart, setPeriodStart] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		getMonth({ data: {} })
			.then((m) => live && setPeriodStart(m.start))
			// unknown (offline, a preview): every line counts, none is "Older"
			.catch(() => live && setPeriodStart(""));
		return () => {
			live = false;
		};
	}, []);
	// how many lines of this period wait for a category, whatever the filters: the chip shows only
	// then. Read again with every new page (a write refreshes it).
	const [reviewCount, setReviewCount] = useState(0);
	useEffect(() => {
		if (periodStart === null) return;
		let live = true;
		actions
			.listTransactions({
				toReview: true,
				from: periodStart || undefined,
				limit: 1,
			})
			.then((p) => live && setReviewCount(p.totalCount))
			.catch(() => {});
		return () => {
			live = false;
		};
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- a new page is the signal to count again
	}, [page, periodStart]);

	// new data from the loader: a new query starts over; the same query (after a write) refreshes the
	// rows it has and keeps the extra pages already loaded
	useEffect(() => {
		if (lastKey.current !== queryKey) {
			lastKey.current = queryKey;
			setQueueTotal(page.totalCount);
			setItems(page.items);
			setCursor(page.nextCursor);
			return;
		}
		setItems((old) => {
			const fresh = new Map(page.items.map((t) => [t.id, t]));
			const seen = new Set<string>();
			const merged = old.map((t) => {
				seen.add(t.id);
				return fresh.get(t.id) ?? t;
			});
			const added = page.items.filter((t) => !seen.has(t.id));
			// one that is new takes its place among the days: a line can be written for last week
			return added.length
				? [...added, ...merged].sort(
						(a, b) =>
							b.bookingDate.localeCompare(a.bookingDate) ||
							b.id.localeCompare(a.id),
					)
				: merged;
		});
	}, [page, queryKey]);

	// search as you type, a beat after the last key
	useEffect(() => {
		if ((query.q ?? "") === search) return;
		const t = setTimeout(
			() => onQuery({ ...query, q: search || undefined }),
			300,
		);
		return () => clearTimeout(t);
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- only typing triggers it
	}, [search]);

	const loadMore = async () => {
		if (!cursor || loadingMore) return;
		setLoadingMore(true);
		setMoreError(null);
		try {
			const next = await actions.listTransactions({ ...query, cursor });
			setItems((old) => {
				const ids = new Set(old.map((t) => t.id));
				return [...old, ...next.items.filter((t) => !ids.has(t.id))];
			});
			setCursor(next.nextCursor);
		} catch (e) {
			setMoreError(errorText(e));
		} finally {
			setLoadingMore(false);
		}
	};

	// load more once the end of the list scrolls into view
	const sentinel = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const el = sentinel.current;
		if (!el || !cursor) return;
		const io = new IntersectionObserver(
			([e]) => e.isIntersecting && void loadMore(),
			{ rootMargin: "600px" },
		);
		io.observe(el);
		return () => io.disconnect();
	});

	const groups = useMemo(() => {
		const out: { day: string; items: TxRow[]; sum: number }[] = [];
		// a day adds up what is in the person's own currency
		const counted = (t: TxRow) =>
			t.internalTransfer || t.currency !== format.style.currency
				? 0
				: t.amountCents;
		for (const t of items) {
			const last = out[out.length - 1];
			if (last && last.day === t.bookingDate) {
				last.items.push(t);
				last.sum += counted(t);
			} else
				out.push({
					day: t.bookingDate,
					items: [t],
					sum: counted(t),
				});
		}
		// a move between their own accounts shows once, both sides folded
		return out.map((g) => ({ ...g, entries: foldTransfers(g.items) }));
	}, [items, format]);

	const selected = items.find((t) => t.id === selectedId) ?? null;
	// the detail's view (its category list): the sheet's title and back button
	const detail = useTxDetailState(selected);
	// walking "To review": "3 of 8" counted from the set as it was when the filter went on (each line
	// done leaves the server's set, not this list)
	const [queueTotal, setQueueTotal] = useState(page.totalCount);
	const queueIndex =
		query.toReview && selected
			? items.findIndex((t) => t.id === selected.id)
			: -1;
	const queueMeta =
		queueIndex >= 0
			? `${queueIndex + 1} of ${Math.max(queueTotal, items.length)}`
			: undefined;
	// a category saved in "To review" moves on to the next line still waiting (a merchant's other lines
	// are done too when the rule went with it)
	const nextInQueue = (t: TxRow, rule: boolean) => {
		if (!query.toReview) return;
		const i = items.findIndex((x) => x.id === t.id);
		const next = items
			.slice(i + 1)
			.find((x) => needsReview(x) && !(rule && x.merchant === t.merchant));
		if (next) setSelectedId(next.id);
	};
	const replace = (t: TxRow) =>
		setItems((old) => old.map((x) => (x.id === t.id ? t : x)));
	/** a written line that was removed leaves the list, and its detail closes */
	const drop = (id: string) => {
		setSelectedId(null);
		setItems((old) => old.filter((x) => x.id !== id));
	};
	const accountName = (id: string) => {
		const a = accounts.find((x) => x.id === id);
		return a && a.role !== "main" ? a.name : null;
	};
	const chips = activeFilters(query, accounts, format);
	const filtered = chips.length > 0 || Boolean(query.q);
	// the filters set in the sheet ("To review" has its own chip)
	const sheetChips = chips.filter((c) => c.key !== "toReview");
	const onlyReview = query.toReview && sheetChips.length === 0 && !query.q;

	// The search field: pinned under the header once the page scrolls past it, where it takes over the
	// header's veil (data-tabs-pinned: the header then ends flat, as above a pinned tabs band). Its
	// height places the day headers and the side panel under it. The chips row under it scrolls away;
	// once it has gone, a filter button folds into the end of the field (chipsGone).
	const barSentinel = useRef<HTMLDivElement>(null);
	const bar = useRef<HTMLDivElement>(null);
	const chipsRow = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const wrap = useRef<HTMLDivElement>(null);
	const [barPinned, setBarPinned] = useState(false);
	const [chipsGone, setChipsGone] = useState(false);
	const [barHeight, setBarHeight] = useState(0);
	useEffect(() => {
		const el = barSentinel.current;
		const root = pageScroller();
		if (!el || !root) return;
		let raf = 0;
		const measure = () => {
			raf = 0;
			const header = document.querySelector<HTMLElement>("[data-page-header]");
			const bottom = header?.getBoundingClientRect().bottom ?? 64;
			setBarPinned(el.getBoundingClientRect().top < bottom - 0.5);
			const barBottom = bar.current?.getBoundingClientRect().bottom ?? bottom;
			const chips = chipsRow.current?.getBoundingClientRect();
			setChipsGone(Boolean(chips && chips.bottom <= barBottom + 0.5));
			// the day header stuck under the field gets its bottom hairline (a band with an edge, so the
			// rows sliding under it never read as part of it)
			for (const h of listRef.current?.querySelectorAll<HTMLElement>(
				"[data-day-header]",
			) ?? []) {
				const top = h.getBoundingClientRect().top;
				const stuck =
					top <= barBottom + 1 &&
					(h.parentElement?.getBoundingClientRect().bottom ?? 0) >
						top + h.offsetHeight + 1;
				h.toggleAttribute("data-stuck", stuck);
			}
		};
		const onScroll = () => {
			if (!raf) raf = requestAnimationFrame(measure);
		};
		measure();
		root.addEventListener("scroll", onScroll, { passive: true });
		window.addEventListener("resize", onScroll);
		// the list changing under a still page (a filter, a page loaded, a row written) measures again:
		// a day section kept by its key would otherwise keep a hairline from where it used to be
		const ro = new ResizeObserver(onScroll);
		if (wrap.current) ro.observe(wrap.current);
		return () => {
			root.removeEventListener("scroll", onScroll);
			window.removeEventListener("resize", onScroll);
			ro.disconnect();
			cancelAnimationFrame(raf);
		};
	}, []);
	useEffect(() => {
		const el = bar.current;
		if (!el) return;
		// the exact height, not offsetHeight rounded down: a pixel short and a row shows between the
		// field and the stuck day header
		const ro = new ResizeObserver(() =>
			setBarHeight(el.getBoundingClientRect().height),
		);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	// narrower again (a tablet turned): the row open in the panel must not pop up as a sheet
	useEffect(() => {
		if (!desktop) setSelectedId(null);
	}, [desktop]);

	// wide screen: the first row is open in the side panel, so the panel is never empty
	useEffect(() => {
		if (desktop && items[0] && !items.some((t) => t.id === selectedId))
			setSelectedId(items[0].id);
	}, [desktop, selectedId, items]);

	// a filtered set says what it adds up to, as the list's first line (a total of zero is left out)
	const summary =
		filtered && !onlyReview ? (
			<p className="px-4 pt-3 pb-1 text-meta text-muted-foreground sm:px-5">
				{plural(page.totalCount, "match", "matches")}
				{page.sumCents ? (
					<>
						{" · "}
						<Money cents={page.sumCents} signed whole />
						&nbsp;in total
					</>
				) : null}
				{page.otherSums.map((x) => (
					<Fragment key={x.currency}>
						{" · "}
						<Money cents={x.cents} currency={x.currency} signed />
						&nbsp;apart
					</Fragment>
				))}
			</p>
		) : null;

	const row = (t: TxRow, flat?: boolean) => (
		<TxRowItem
			key={t.id}
			t={t}
			selected={desktop && t.id === selectedId}
			accountName={accountName(t.accountId)}
			kind={rowKind(t, accounts, loan)}
			day={flat ? shortDay(t.bookingDate, today, format) : undefined}
			onOpen={() => setSelectedId(t.id)}
		/>
	);

	const list = (
		<div ref={listRef} className={cn(SURFACE, "overflow-clip")}>
			{summary}
			{query.toReview ? (
				// To review: one flat list, the date on each row (a day header over a single row would only
				// repeat that row's amount); the lines from before this pay period under "Older"
				<ReviewList
					items={items}
					periodStart={periodStart}
					row={(t) => row(t, true)}
				/>
			) : (
				groups.map((g) => (
					<section key={g.day} aria-labelledby={`day-${g.day}`}>
						<h2
							id={`day-${g.day}`}
							data-day-header
							// a plain band of the card's own colour: no glass of its own, the page header's veil
							// above it is the only blur. Stuck, it gets a hairline as its bottom edge
							className={`sticky z-20 flex h-10 items-end justify-between bg-card px-4 pb-2 font-medium text-meta text-muted-foreground transition-shadow data-stuck:shadow-[0_1px_0_var(--color-border)] ${UNDER_BAR}`}
						>
							<span>{format.dayHeading(g.day, today)}</span>
							{g.sum && g.entries.length > 1 ? (
								<span className="amount">
									{format.money(g.sum, { signed: g.sum > 0 })}
								</span>
							) : null}
						</h2>
						<RowList>
							{g.entries.map((e) =>
								e.kind === "tx" ? (
									row(e.t)
								) : (
									<MoveRowItem
										key={e.out.id}
										out={e.out}
										into={e.in}
										accounts={accounts}
										selected={
											desktop &&
											(e.out.id === selectedId || e.in.id === selectedId)
										}
										onOpen={() => setSelectedId(e.out.id)}
									/>
								),
							)}
						</RowList>
					</section>
				))
			)}
			<div
				ref={sentinel}
				className="flex min-h-14 items-center justify-center px-4 py-3 text-meta text-muted-foreground"
			>
				{loadingMore ? (
					<Spinner aria-label="Loading more" />
				) : moreError ? (
					<span className="flex items-center gap-3">
						{moreError}
						<Button size="sm" variant="outline" onClick={() => void loadMore()}>
							Retry
						</Button>
					</span>
				) : cursor ? (
					<Button
						size="sm"
						variant="quiet"
						className="h-11 px-3.5"
						onClick={() => void loadMore()}
					>
						Load more
					</Button>
				) : items.length ? (
					<span>That’s everything{filtered ? " for these filters" : ""}.</span>
				) : null}
			</div>
		</div>
	);

	return (
		<>
			{/* no line under the title: a filtered set's count is the list's first line, so typing never
			    moves the page */}
			{/* reached from another screen's "Its transactions ›" (state.from): a back button on a phone */}
			<PageHeader
				title="Activity"
				back={Boolean(cameFrom)}
				actions={
					<Button
						variant="quiet"
						size="sm"
						aria-label="Write an expense or an income"
						aria-haspopup="dialog"
						onClick={() => setWriting(true)}
					>
						<PlusIcon data-icon="inline-start" />
						Write
					</Button>
				}
			/>
			<div
				ref={wrap}
				style={{ "--bar-h": `${barHeight}px` } as React.CSSProperties}
				className="flex flex-col"
			>
				<div ref={barSentinel} aria-hidden="true" className="h-0" />
				<div
					ref={bar}
					data-tabs-pinned={barPinned || undefined}
					data-under={barPinned || undefined}
					// an inline value: .veil sets its own fade after the utilities. A short fade hangs over the
					// list: the card's top, cut where it slides under the field, melts into the veil instead of
					// ending flat between two side borders. It covers only the empty top of a stuck day header
					// (its text sits at the bottom of its 40 px), so the header's words stay sharp
					style={{ "--veil-fade": "14px" } as React.CSSProperties}
					className={`veil sticky z-30 -mx-[var(--gutter)] flex items-center gap-2 px-[var(--gutter)] pt-1 pb-2 ${UNDER_HEADER}`}
				>
					<div className="relative min-w-0 flex-1">
						<SearchIcon
							className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
							aria-hidden="true"
						/>
						<InputBase
							type="search"
							aria-label="Search transactions by merchant, note or amount"
							// a phone has room for one word; the hint is the field's label anyway
							placeholder={roomy ? "Search merchant, note or amount" : "Search"}
							value={search}
							enterKeyHint="search"
							onChange={(e) => setSearch(e.target.value)}
							className={searchFieldClass}
						/>
					</div>
					{/* the chips row has scrolled away: Filters (and its count) folds in here */}
					{chipsGone ? (
						<Button
							variant="quiet"
							className="h-9 shrink-0 gap-1.5 px-2 pointer-coarse:h-10"
							onClick={() => setFiltersOpen(true)}
							aria-label={
								chips.length ? `Filters, ${chips.length} on` : "Filters"
							}
						>
							<ListFilterIcon aria-hidden="true" />
							{chips.length ? (
								<span className="grid size-5 place-items-center rounded-full bg-primary text-caption text-primary-foreground">
									{chips.length}
								</span>
							) : null}
						</Button>
					) : null}
				</div>
				{/* Filters, then "To review" when something waits, then the active filters. They wrap rather
				    than scroll (a cut chip hides the × that removes it) and scroll away with the page */}
				<div ref={chipsRow} className="flex flex-wrap gap-2 pt-1 pb-4 lg:pb-5">
					{/* filled like the chips beside it, no outline: one family of pills */}
					<Button
						variant="secondary"
						size="lg"
						className="h-11 shrink-0 rounded-full px-4 lg:h-10"
						onClick={() => setFiltersOpen(true)}
					>
						<ListFilterIcon data-icon="inline-start" />
						<span className="text-meta">Filters</span>
						{sheetChips.length ? (
							<span className="ml-0.5 grid size-5 place-items-center rounded-full bg-primary text-caption text-primary-foreground">
								{sheetChips.length}
							</span>
						) : null}
					</Button>
					{reviewCount > 0 || query.toReview ? (
						<ButtonBase
							type="button"
							aria-pressed={Boolean(query.toReview)}
							onClick={() =>
								onQuery({
									...query,
									toReview: query.toReview ? undefined : true,
								})
							}
							className={`pressable inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-4 font-medium text-meta transition-colors lg:h-10 ${
								query.toReview
									? "bg-primary-soft text-primary"
									: "bg-secondary text-secondary-foreground hover:bg-muted"
							}`}
						>
							<span
								className="size-2 rounded-full bg-caution-dot"
								aria-hidden="true"
							/>
							To review
							{reviewCount > 0 ? (
								<span className="amount text-muted-foreground">
									{reviewCount}
								</span>
							) : null}
							{query.toReview ? (
								<XIcon className="size-3.5" aria-hidden="true" />
							) : null}
						</ButtonBase>
					) : null}
					{sheetChips.map((c) => (
						<ButtonBase
							key={c.key}
							type="button"
							onClick={() => onQuery(c.clear(query))}
							className="pressable inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-primary-soft px-4 font-medium text-meta text-primary-strong lg:h-10"
							aria-label={`Remove filter ${c.label}`}
						>
							{c.label}
							<XIcon className="size-3.5" aria-hidden="true" />
						</ButtonBase>
					))}
				</div>
				<PageBody className="gap-4 lg:gap-5">
					{mealVouchers && query.envelope === "groceries" ? (
						<p className="-mt-1 text-pretty px-1 text-caption text-muted-foreground leading-relaxed">
							Meal vouchers are not listed: they go on a separate card. Month
							adds an estimate of them to Groceries’ spent.
						</p>
					) : null}

					{items.length === 0 ? (
						<EmptyState
							icon={
								onlyReview ? InboxIcon : filtered ? SearchIcon : ReceiptTextIcon
							}
							title={
								onlyReview
									? "Nothing to review"
									: filtered
										? "Nothing matches"
										: "No transactions yet"
							}
							description={
								onlyReview
									? "Every line has a category."
									: filtered
										? "Try fewer filters or another word."
										: "What you write lands here, already sorted, and so does every movement of your bank once it is connected."
							}
							action={
								filtered ? (
									<Button
										variant="outline"
										onClick={() => {
											setSearch("");
											onQuery({});
										}}
									>
										Clear filters
									</Button>
								) : (
									<Button onClick={() => setWriting(true)}>
										Write an expense
									</Button>
								)
							}
						/>
					) : desktop ? (
						<div className="grid grid-cols-[minmax(0,1fr)_26rem] items-start gap-5">
							{list}
							<aside
								aria-label="Transaction detail"
								className={cn(
									SURFACE,
									"sticky top-[calc(5rem+1px+var(--bar-h,0px))] max-h-[calc(100dvh-6rem-var(--bar-h,0px))] overflow-y-auto p-5",
								)}
							>
								{selected ? (
									<div key={detail.sheet.bodyKey} className="fade-in">
										{/* the sheet's back model in the panel: "‹ merchant" over "Category" */}
										{detail.sheet.onBack ? (
											<ButtonBase
												type="button"
												onClick={detail.sheet.onBack}
												className="pressable -mt-2 -ml-2 mb-1 inline-flex min-h-11 max-w-full items-center gap-0.5 rounded-full pr-3 pl-1 text-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
											>
												<ChevronLeftIcon
													className="size-5 shrink-0"
													aria-hidden="true"
												/>
												<span className="truncate">
													{detail.sheet.backLabel}
												</span>
											</ButtonBase>
										) : null}
										<div className="mb-4 flex flex-col gap-1">
											<h2 className="font-semibold text-title">
												{detail.sheet.title}
											</h2>
											{queueMeta ? (
												<p className="text-meta text-muted-foreground">
													{queueMeta}
												</p>
											) : null}
										</div>
										<TxDetail
											tx={selected}
											accounts={accounts}
											onChange={replace}
											onRemoved={drop}
											state={detail}
											onCommit={nextInQueue}
											compact
										/>
									</div>
								) : (
									<p className="py-10 text-center text-body text-muted-foreground">
										Pick a transaction to see it here.
									</p>
								)}
							</aside>
						</div>
					) : (
						list
					)}
				</PageBody>
			</div>

			{!desktop ? (
				<ResponsiveSheet
					open={Boolean(selected)}
					onOpenChange={(o) => {
						// a typed note saves itself as the detail unmounts
						if (!o) setSelectedId(null);
					}}
					// the detail, or its category list swapped in ("‹ merchant" goes back)
					{...detail.sheet}
					description={queueMeta}
				>
					{selected ? (
						<TxDetail
							tx={selected}
							accounts={accounts}
							onChange={replace}
							onRemoved={drop}
							state={detail}
							onCommit={nextInQueue}
						/>
					) : null}
				</ResponsiveSheet>
			) : null}
			<LineSheet open={writing} onOpenChange={setWriting} />
			<FiltersSheet
				open={filtersOpen}
				onOpenChange={setFiltersOpen}
				query={query}
				accounts={accounts}
				today={today}
				onApply={(q) => onQuery({ ...q, q: query.q })}
			/>
		</>
	);
}
