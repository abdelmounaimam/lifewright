// Visits: an agenda, day by day, that says what cannot both be made. Accepting, moving or declining is a
// request: the assistant shows the exact answer and nothing leaves without a yes.

import { dayIn } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import { useViewer } from "@lifewright/app/screen";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { EmptyState } from "@lifewright/ui/empty-state";
import { useLast } from "@lifewright/ui/hooks";
import { ButtonLink } from "@lifewright/ui/link";
import { PageBody, Section, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { StatusPill } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import {
	CalendarIcon,
	ChevronRightIcon,
	ScaleIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import type { HomeRow, VisitRow } from "#/housing/contract";
import { clashText } from "#/housing/engine/today";
import { duration } from "#/housing/text";

import { addressOf, useTexts } from "./bits";
import { CompareSheet } from "./compare-sheet";
import { VisitSheet } from "./visit-sheet";
import { visitState } from "./words";

const TABS = ["coming", "past"] as const;
const isComing = (v: VisitRow) =>
	!v.past && (v.status === "offered" || v.status === "accepted");

export function VisitsScreen({
	visits,
	visit,
	homes,
	onOpen,
}: {
	visits: VisitRow[];
	visit: VisitRow | null;
	/** the ones that can be compared */
	homes: Pick<HomeRow, "id" | "name">[];
	onOpen: (id: string | null) => void;
}) {
	const { dayLong } = useTexts();
	const [tab, setTab] = useScreenTab("visits", TABS, "coming");
	const [compare, setCompare] = useState(false);
	const shown = useLast(visit);
	const coming = visits.filter(isComing);
	const past = visits.filter((v) => !isComing(v)).reverse();
	const days = [...new Set(coming.map((v) => v.day))];
	return (
		<>
			<PageHeader
				title="Visits"
				description={
					visits.length
						? coming.length
							? `${plural(coming.length, "visit")} to come`
							: "None to come"
						: undefined
				}
				actions={
					homes.length > 1 ? (
						<Button
							size="sm"
							variant="outline"
							onClick={() => setCompare(true)}
						>
							<ScaleIcon data-icon="inline-start" aria-hidden="true" />
							Compare
						</Button>
					) : undefined
				}
			/>
			<PageBody className="gap-4 lg:gap-4">
				{visits.length ? (
					<ScreenTabs
						label="Visits"
						value={tab}
						onChange={setTab}
						tabs={[
							{ value: "coming", label: "To come" },
							{ value: "past", label: "Past" },
						]}
						className="gap-5"
					>
						<ScreenTabPanel value="coming" className="flex flex-col gap-6">
							{days.length ? (
								days.map((day) => (
									<Section
										key={day ?? "none"}
										title={day ? dayLong(day) : "Waits for a time"}
									>
										<Agenda
											visits={coming.filter((v) => v.day === day)}
											onOpen={onOpen}
										/>
									</Section>
								))
							) : (
								<p
									className={cn(
										SURFACE,
										"px-6 py-10 text-center text-body text-muted-foreground",
									)}
								>
									No visit to come.
								</p>
							)}
						</ScreenTabPanel>
						<ScreenTabPanel value="past">
							{past.length ? (
								<Agenda visits={past} onOpen={onOpen} dated />
							) : (
								<p
									className={cn(
										SURFACE,
										"px-6 py-10 text-center text-body text-muted-foreground",
									)}
								>
									The homes you saw come here, with what you thought of them.
								</p>
							)}
						</ScreenTabPanel>
					</ScreenTabs>
				) : (
					<EmptyState
						icon={CalendarIcon}
						title="No visit yet"
						description="When someone offers a time, tell your assistant, or add it from the home."
						action={
							<ButtonLink size="lg" className="px-5" to="/homes">
								See the homes
							</ButtonLink>
						}
					/>
				)}
			</PageBody>
			{shown ? (
				<VisitSheet
					key={shown.id}
					visit={visit ?? shown}
					open={visit !== null}
					onClose={() => onOpen(null)}
				/>
			) : null}
			{compare ? (
				<CompareSheet homes={homes} onClose={() => setCompare(false)} />
			) : null}
		</>
	);
}

const timesLeft = (v: VisitRow) => {
	const left = v.slots.filter((s) => !s.past).length;
	return left ? plural(left, "time") : "No time";
};

function Agenda({
	visits,
	onOpen,
	dated = false,
}: {
	visits: VisitRow[];
	onOpen: (id: string) => void;
	/** the day is not above: each row says its own */
	dated?: boolean;
}) {
	const t = useTexts();
	const { timeZone } = useViewer();
	const today = dayIn(timeZone);
	return (
		<ul
			className={cn(
				SURFACE,
				"flex flex-col divide-y divide-border overflow-hidden",
			)}
		>
			{visits.map((v) => {
				const state = visitState(v);
				const [clash] = v.clashes;
				return (
					<li key={v.id}>
						<ButtonBase
							type="button"
							onClick={() => onOpen(v.id)}
							aria-haspopup="dialog"
							className="pressable flex w-full items-start gap-3 px-4 py-3.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5"
						>
							<span className="flex w-14 shrink-0 flex-col">
								<span className="amount font-semibold text-body">
									{dated
										? v.day
											? t.dayShort(v.day)
											: "No day"
										: v.time
											? t.time(v.time)
											: v.day
												? "No hour"
												: timesLeft(v)}
								</span>
								<span className="text-meta text-muted-foreground">
									{dated
										? v.time && t.time(v.time)
										: v.minutes
											? duration(v.minutes)
											: v.day === today
												? "Today"
												: ""}
								</span>
							</span>
							<span className="flex min-w-0 flex-1 flex-col gap-1">
								<span className="line-clamp-2 break-words font-medium text-body leading-snug">
									{v.homeName}
								</span>
								<span className="line-clamp-2 text-meta text-muted-foreground">
									{addressOf(v)}
								</span>
								<StatusPill
									size="sm"
									status={state.status}
									className="self-start"
								>
									{state.label}
								</StatusPill>
								{clash ? (
									<span
										className={cn(
											"flex gap-1.5 text-pretty text-meta",
											clash.kind === "check" ? "text-caution" : "text-negative",
										)}
									>
										<TriangleAlertIcon
											className="mt-0.5 size-3.5 shrink-0"
											aria-hidden="true"
										/>
										{clashText(clash, t)}
									</span>
								) : null}
								{v.warning ? (
									<span className="flex gap-1.5 text-meta text-negative">
										<TriangleAlertIcon
											className="mt-0.5 size-3.5 shrink-0"
											aria-hidden="true"
										/>
										Asks for money before the visit
									</span>
								) : null}
							</span>
							<ChevronRightIcon
								className="mt-1 size-4 shrink-0 text-muted-foreground"
								aria-hidden="true"
							/>
						</ButtonBase>
					</li>
				);
			})}
		</ul>
	);
}
