// A data table on TanStack Table: sort by a column header, search every column at once, filter a
// column by several of its values (a facet menu with counts), hide columns, page through the rows,
// open a row. The app gives its rows and columns (`ColumnDef<Row, unknown>`: a cell reads
// `row.original`, typed); everything else lives here.
//
//   <DataTable
//     data={rows}
//     columns={columns}
//     facets={[{ column: "status", title: "Status" }]}
//     initialSorting={[{ id: "date", desc: true }]}
//     onRowClick={open}
//     rowLabel={(r) => `Open ${r.name}`}
//   />
//
// A column's `meta.label` names it in the columns menu, `meta.className` goes on its header and cells
// (`hidden md:table-cell` hides it on a phone). The table scrolls sideways inside its own box: the page
// never does. A clickable row opens by mouse anywhere on it, and by keyboard, screen reader or agent
// through a button in its first cell, named by `rowLabel`.

import {
	type Column,
	type ColumnDef,
	type ColumnFiltersState,
	flexRender,
	getCoreRowModel,
	getFacetedUniqueValues,
	getFilteredRowModel,
	getPaginationRowModel,
	getSortedRowModel,
	type Row,
	type RowData,
	type SortingState,
	useReactTable,
	type VisibilityState,
} from "@tanstack/react-table";
import {
	ArrowDownIcon,
	ArrowUpIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ChevronsUpDownIcon,
	Columns3Icon,
	ListFilterIcon,
	SearchIcon,
	XIcon,
} from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import { Badge } from "./badge";
import { Button, ButtonBase, buttonVariants } from "./button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "./dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./input-group";

/** The type of a column: an app takes it from here, never from the table library. */
export type { ColumnDef };

declare module "@tanstack/react-table" {
	interface ColumnMeta<TData extends RowData, TValue> {
		/** the column's name in the columns menu */
		label?: string;
		/** classes of its header and cells (`hidden md:table-cell`, `text-right`) */
		className?: string;
	}
}

/** A filter that keeps a row when the column's value is one of the chosen ones (none chosen: all). */
export function inSet<T>(row: Row<T>, id: string, value: unknown) {
	if (!Array.isArray(value) || value.length === 0) return true;
	return value.includes(String(row.getValue(id)));
}

/** A header that sorts its column: ascending, descending, then back to ascending. */
export function SortHeader<T>({
	column,
	title,
	className,
}: {
	column: Column<T, unknown>;
	title: string;
	className?: string;
}) {
	const sorted = column.getIsSorted();
	return (
		<Button
			variant="ghost"
			size="sm"
			className={cn("-ml-2 h-8 px-2 pointer-coarse:h-9", className)}
			onClick={() => column.toggleSorting(sorted === "asc")}
			aria-label={
				sorted
					? `${title}, sorted ${sorted === "asc" ? "ascending" : "descending"}`
					: `${title}, sort`
			}
		>
			{title}
			{sorted === "asc" ? (
				<ArrowUpIcon aria-hidden="true" />
			) : sorted === "desc" ? (
				<ArrowDownIcon aria-hidden="true" />
			) : (
				<ChevronsUpDownIcon className="opacity-40" aria-hidden="true" />
			)}
		</Button>
	);
}

/** A column filtered by a menu of its values. */
export type DataTableFacet = {
	column: string;
	title: string;
	/** how a value shows in the menu (an icon and a label) */
	label?: (value: string) => React.ReactNode;
};

const FILTER_BUTTON = cn(
	buttonVariants({ variant: "outline", size: "sm" }),
	"h-9 border-dashed pointer-coarse:h-10",
);

function FacetFilter<T>({
	column,
	title,
	label,
}: {
	column: Column<T, unknown>;
	title: string;
	label?: (value: string) => React.ReactNode;
}) {
	const values = [...column.getFacetedUniqueValues().entries()].sort(
		(a, b) => b[1] - a[1],
	);
	const raw = column.getFilterValue();
	const selected = new Set(Array.isArray(raw) ? raw.map((v) => String(v)) : []);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				className={FILTER_BUTTON}
				aria-label={
					selected.size
						? `Filter by ${title.toLowerCase()}, ${selected.size} chosen`
						: `Filter by ${title.toLowerCase()}`
				}
			>
				<ListFilterIcon aria-hidden="true" />
				{title}
				{selected.size > 0 ? (
					<Badge variant="secondary" className="ml-0.5 rounded-sm px-1.5">
						{selected.size}
					</Badge>
				) : null}
			</DropdownMenuTrigger>
			<DropdownMenuContent className="max-h-80 w-60 overflow-y-auto">
				<DropdownMenuGroup>
					<DropdownMenuLabel>{title}</DropdownMenuLabel>
					<DropdownMenuSeparator />
					{values.map(([v, count]) => {
						const value = String(v);
						return (
							<DropdownMenuCheckboxItem
								key={value}
								value={value}
								checked={selected.has(value)}
								onCheckedChange={(on) => {
									const next = new Set(selected);
									if (on) next.add(value);
									else next.delete(value);
									column.setFilterValue(next.size ? [...next] : undefined);
								}}
							>
								<span className="flex min-w-0 flex-1 items-center gap-2 truncate">
									{label ? label(value) : value}
								</span>
								<span className="ml-auto text-muted-foreground text-xs tabular-nums">
									{count}
								</span>
							</DropdownMenuCheckboxItem>
						);
					})}
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function DataTable<T>({
	data,
	columns,
	facets = [],
	searchPlaceholder = "Search…",
	searchLabel = "Search the table",
	initialSorting = [],
	initialVisibility = {},
	onRowClick,
	rowLabel,
	pageSize = 20,
	empty = "No results.",
	minWidth = "720px",
}: {
	data: readonly T[];
	columns: ColumnDef<T, unknown>[];
	facets?: readonly DataTableFacet[];
	searchPlaceholder?: string;
	/** the accessible name of the search field */
	searchLabel?: string;
	initialSorting?: SortingState;
	initialVisibility?: VisibilityState;
	onRowClick?: (row: T) => void;
	/** the name of the button that opens a row (required for a clickable row to be reachable) */
	rowLabel?: (row: T) => string;
	pageSize?: number;
	empty?: string;
	/** under this width the table scrolls inside its box instead of squeezing its columns */
	minWidth?: string;
}) {
	const [sorting, setSorting] = React.useState<SortingState>(initialSorting);
	const [globalFilter, setGlobalFilter] = React.useState("");
	const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
		[],
	);
	const [columnVisibility, setColumnVisibility] =
		React.useState<VisibilityState>(initialVisibility);
	const rows = React.useMemo(() => [...data], [data]);

	const table = useReactTable<T>({
		data: rows,
		columns,
		state: { sorting, globalFilter, columnFilters, columnVisibility },
		onSortingChange: setSorting,
		onGlobalFilterChange: setGlobalFilter,
		onColumnFiltersChange: setColumnFilters,
		onColumnVisibilityChange: setColumnVisibility,
		getCoreRowModel: getCoreRowModel(),
		getSortedRowModel: getSortedRowModel(),
		getFilteredRowModel: getFilteredRowModel(),
		getPaginationRowModel: getPaginationRowModel(),
		getFacetedUniqueValues: getFacetedUniqueValues(),
		globalFilterFn: "includesString",
		initialState: { pagination: { pageIndex: 0, pageSize } },
	});

	const filtered = globalFilter !== "" || columnFilters.length > 0;
	const { pageIndex } = table.getState().pagination;
	const shown = table.getFilteredRowModel().rows.length;
	const hideable = table.getAllColumns().filter((c) => c.getCanHide());
	const visibleCount = table.getVisibleLeafColumns().length;

	return (
		<div data-slot="data-table" className="flex min-w-0 flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				<InputGroup className="h-9 w-full sm:w-64 pointer-coarse:h-10">
					<InputGroupAddon>
						<SearchIcon aria-hidden="true" />
					</InputGroupAddon>
					<InputGroupInput
						type="search"
						value={globalFilter}
						onChange={(e) => setGlobalFilter(e.target.value)}
						placeholder={searchPlaceholder}
						aria-label={searchLabel}
					/>
				</InputGroup>
				{facets.map((f) => {
					const column = table.getColumn(f.column);
					return column ? (
						<FacetFilter
							key={f.column}
							column={column}
							title={f.title}
							label={f.label}
						/>
					) : null;
				})}
				{filtered ? (
					<Button
						variant="ghost"
						size="sm"
						className="h-9 pointer-coarse:h-10"
						onClick={() => {
							setGlobalFilter("");
							setColumnFilters([]);
						}}
					>
						Reset
						<XIcon aria-hidden="true" />
					</Button>
				) : null}
				{hideable.length ? (
					<DropdownMenu>
						<DropdownMenuTrigger
							className={cn(
								buttonVariants({ variant: "outline", size: "sm" }),
								"ml-auto hidden h-9 sm:inline-flex",
							)}
							aria-label="Choose the columns"
						>
							<Columns3Icon aria-hidden="true" />
							Columns
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end">
							<DropdownMenuGroup>
								{hideable.map((c) => (
									<DropdownMenuCheckboxItem
										key={c.id}
										value={c.id}
										checked={c.getIsVisible()}
										onCheckedChange={(on) => c.toggleVisibility(Boolean(on))}
									>
										{c.columnDef.meta?.label ?? c.id}
									</DropdownMenuCheckboxItem>
								))}
							</DropdownMenuGroup>
						</DropdownMenuContent>
					</DropdownMenu>
				) : null}
			</div>

			<div className="overflow-x-auto rounded-xl border border-border">
				<table className="w-full caption-bottom text-sm" style={{ minWidth }}>
					<thead className="bg-muted/50">
						{table.getHeaderGroups().map((group) => (
							<tr key={group.id} className="border-border border-b">
								{group.headers.map((h) => (
									<th
										key={h.id}
										scope="col"
										className={cn(
											"h-10 whitespace-nowrap px-3 text-left align-middle font-medium text-muted-foreground",
											h.column.columnDef.meta?.className,
										)}
									>
										{h.isPlaceholder
											? null
											: flexRender(h.column.columnDef.header, h.getContext())}
									</th>
								))}
							</tr>
						))}
					</thead>
					<tbody>
						{table.getRowModel().rows.length ? (
							table.getRowModel().rows.map((row) => (
								<tr
									key={row.id}
									onClick={
										onRowClick ? () => onRowClick(row.original) : undefined
									}
									className={cn(
										"border-border border-b transition-colors last:border-0",
										onRowClick && "cursor-pointer hover:bg-muted/50",
									)}
								>
									{row.getVisibleCells().map((cell, i) => {
										const content = flexRender(
											cell.column.columnDef.cell,
											cell.getContext(),
										);
										return (
											<td
												key={cell.id}
												className={cn(
													"px-3 py-2.5 align-middle",
													cell.column.columnDef.meta?.className,
												)}
											>
												{onRowClick && i === 0 ? (
													<ButtonBase
														className="block w-full rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
														aria-label={rowLabel?.(row.original)}
														onClick={(e) => {
															// the row's own click opens it once
															e.stopPropagation();
															onRowClick(row.original);
														}}
													>
														{content}
													</ButtonBase>
												) : (
													content
												)}
											</td>
										);
									})}
								</tr>
							))
						) : (
							<tr>
								<td
									colSpan={visibleCount}
									className="h-24 text-center text-muted-foreground"
								>
									{empty}
								</td>
							</tr>
						)}
					</tbody>
				</table>
			</div>

			<div className="flex items-center justify-between gap-2 text-sm">
				<span className="text-muted-foreground" aria-live="polite">
					{shown} row{shown === 1 ? "" : "s"}
					{filtered ? ` of ${rows.length}` : ""}
				</span>
				{/* one page has no other to go to */}
				<div
					className="flex items-center gap-2"
					hidden={table.getPageCount() <= 1}
				>
					<span className="hidden text-muted-foreground tabular-nums sm:inline">
						Page {pageIndex + 1} of {Math.max(table.getPageCount(), 1)}
					</span>
					<Button
						variant="outline"
						size="icon"
						className="pointer-coarse:size-10"
						onClick={() => table.previousPage()}
						disabled={!table.getCanPreviousPage()}
						aria-label="Previous page"
					>
						<ChevronLeftIcon aria-hidden="true" />
					</Button>
					<Button
						variant="outline"
						size="icon"
						className="pointer-coarse:size-10"
						onClick={() => table.nextPage()}
						disabled={!table.getCanNextPage()}
						aria-label="Next page"
					>
						<ChevronRightIcon aria-hidden="true" />
					</Button>
				</div>
			</div>
		</div>
	);
}
