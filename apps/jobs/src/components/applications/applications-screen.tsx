// Every application: those that may still move, then those that are over. Silence longer than what they
// chose puts one among the second: it leaves their mind.

import { Button } from "@lifewright/ui/button";
import {
	type ColumnDef,
	DataTable,
	inSet,
	SortHeader,
} from "@lifewright/ui/data-table";
import { EmptyState } from "@lifewright/ui/empty-state";
import { PageBody } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { useNavigate } from "@tanstack/react-router";
import { BriefcaseBusinessIcon, PlusIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { Application } from "#/jobs/contract";
import { forAYear, topOf } from "#/jobs/engine/pay";
import { stateOf } from "#/jobs/words";
import type { Format } from "#/lib/format";
import { useFormat } from "#/lib/use-format";

import { StatePill } from "../bits";
import { ApplicationForm } from "./application-form";
import { useApplication } from "./application-sheet";

const TABS = ["open", "over"] as const;
type Tab = (typeof TABS)[number];

/** On a phone: the job and where it stands. With room: the rest. */
const WIDE = "hidden md:table-cell";

const columnsOf = ({
	shortDay,
	pay,
	until,
}: Format): ColumnDef<Application, unknown>[] => [
	{
		id: "company",
		accessorFn: (a) => `${a.company} ${a.title}`,
		header: ({ column }) => <SortHeader column={column} title="Application" />,
		meta: { label: "Application" },
		enableHiding: false,
		cell: ({ row: { original: a } }) => (
			<span className="flex min-w-0 flex-col whitespace-normal">
				<span className="font-medium text-body">{a.company}</span>
				<span className="line-clamp-2 text-meta text-muted-foreground">
					{a.title}
				</span>
				{a.waitingFor ? (
					<span className="line-clamp-2 text-meta text-primary-strong">
						They wait for: {a.waitingFor}
						{a.waitingUntil ? `, ${until(a.waitingUntil)}` : ""}
					</span>
				) : null}
			</span>
		),
	},
	{
		id: "stands",
		accessorFn: (a) => stateOf(a.standing),
		header: ({ column }) => <SortHeader column={column} title="Stands" />,
		meta: { label: "Stands", className: "text-right md:text-left" },
		filterFn: inSet,
		cell: ({ row: { original: a } }) => (
			<span className="inline-flex flex-col items-end gap-1 md:items-start">
				<StatePill standing={a.standing} />
				<span className="amount text-caption text-muted-foreground md:hidden">
					{shortDay(a.standing.since ?? a.day)}
				</span>
			</span>
		),
	},
	{
		id: "last",
		accessorFn: (a) => a.standing.since ?? a.day,
		header: ({ column }) => <SortHeader column={column} title="Last step" />,
		meta: { label: "Last step", className: `${WIDE} whitespace-nowrap` },
		cell: ({ row: { original: a } }) => (
			<span className="amount">{shortDay(a.standing.since ?? a.day)}</span>
		),
	},
	{
		id: "day",
		accessorKey: "day",
		header: ({ column }) => <SortHeader column={column} title="Sent" />,
		meta: { label: "Sent", className: `${WIDE} whitespace-nowrap` },
		cell: ({ row: { original: a } }) =>
			a.standing.sent ? (
				<span className="amount">{shortDay(a.day)}</span>
			) : (
				<span className="text-muted-foreground">Not yet</span>
			),
	},
	{
		id: "source",
		accessorFn: (a) => a.source ?? "Not said",
		header: ({ column }) => <SortHeader column={column} title="Found at" />,
		meta: { label: "Found at", className: WIDE },
		filterFn: inSet,
	},
	{
		id: "pay",
		// one order for all: what it makes in a year
		accessorFn: (a) => {
			const year = a.pay && forAYear(a.pay);
			return year ? topOf(year) : -1;
		},
		header: ({ column }) => <SortHeader column={column} title="Pay" />,
		meta: { label: "Pay", className: "hidden xl:table-cell whitespace-nowrap" },
		cell: ({ row: { original: a } }) =>
			a.pay ? (
				<span className="amount">{pay(a.pay)}</span>
			) : (
				<span className="text-muted-foreground">Not read</span>
			),
	},
];

const EMPTY: Record<Tab, string> = {
	open: "Nothing is open.",
	over: "Nothing is over yet.",
};

export function ApplicationsScreen({
	view,
	open,
}: {
	view: { applications: Application[] };
	/** the one a link asked for */
	open?: string;
}) {
	const format = useFormat();
	const columns = useMemo(() => columnsOf(format), [format]);
	const [tab, setTab] = useScreenTab<Tab>("applications", TABS, "open");
	const [adding, setAdding] = useState(false);
	const application = useApplication();
	const navigate = useNavigate();
	const { applications } = view;

	useEffect(() => {
		if (!open) return;
		application.open(open);
		// the address asks once: closed, it stays closed after a reload
		void navigate({
			to: "/applications",
			search: {},
			replace: true,
			hash: true,
			state: true,
		});
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- opened when the address asks for it
	}, [open]);

	const lists: Record<Tab, Application[]> = {
		open: applications.filter((a) => a.standing.open),
		over: applications.filter((a) => !a.standing.open),
	};
	const add = () => setAdding(true);
	return (
		<>
			<PageHeader
				title="Applications"
				actions={
					applications.length ? (
						<Button size="sm" onClick={add}>
							<PlusIcon data-icon="inline-start" />
							Add
						</Button>
					) : undefined
				}
			/>
			{applications.length ? (
				<ScreenTabs
					value={tab}
					onChange={setTab}
					label="Applications"
					className="-mt-2.5 gap-4 lg:mt-0 lg:gap-5"
					tabs={[
						{ value: "open", label: `Open ${lists.open.length}` },
						{ value: "over", label: `Over ${lists.over.length}` },
					]}
				>
					{TABS.map((t) => (
						<ScreenTabPanel key={t} value={t}>
							<DataTable
								data={lists[t]}
								columns={columns}
								facets={[
									{ column: "stands", title: "Stands" },
									{ column: "source", title: "Found at" },
								]}
								searchPlaceholder="Company or job"
								searchLabel="Search the applications"
								initialSorting={[{ id: "last", desc: true }]}
								onRowClick={(a) => application.open(a.id)}
								rowLabel={(a) => `Open ${a.company}, ${a.title}`}
								empty={EMPTY[t]}
								minWidth="100%"
							/>
						</ScreenTabPanel>
					))}
				</ScreenTabs>
			) : (
				<PageBody>
					<EmptyState
						icon={BriefcaseBusinessIcon}
						title="Your applications"
						description="Add the ones you already sent, with their day. From then on this is the only list you keep."
						action={<Button onClick={add}>Add an application</Button>}
					/>
				</PageBody>
			)}
			<ResponsiveSheet
				open={adding}
				onOpenChange={setAdding}
				title="A new application"
			>
				{adding ? (
					<ApplicationForm
						onDone={(id) => {
							setAdding(false);
							application.open(id);
						}}
					/>
				) : null}
			</ResponsiveSheet>
			{application.sheet}
		</>
	);
}
