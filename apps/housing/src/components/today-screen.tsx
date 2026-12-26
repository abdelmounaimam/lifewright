// Today: the days left, one sentence that says what matters, what waits for the person, the next visits,
// then how far the homes written to went and the rhythm of the weeks.

import { plural } from "@lifewright/app/numbers";
import { ComputerCard, useViewer } from "@lifewright/app/screen";
import type { LastRun } from "@lifewright/app/worker";
import { Card } from "@lifewright/ui/card";
import {
	Bar,
	BarChart,
	type ChartConfig,
	ChartContainer,
	ChartLegend,
	ChartLegendContent,
	ChartTooltip,
	ChartTooltipContent,
	XAxis,
} from "@lifewright/ui/chart";
import { EmptyState } from "@lifewright/ui/empty-state";
import { ButtonLink, Link } from "@lifewright/ui/link";
import { CARD_PAD, PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { RowList } from "@lifewright/ui/rows";
import { Steps } from "@lifewright/ui/steps";
import { cn } from "@lifewright/ui/utils";
import {
	CalendarIcon,
	ChevronRightIcon,
	CircleAlertIcon,
	FileTextIcon,
	HouseIcon,
	InfoIcon,
	LinkIcon,
	type LucideIcon,
	MailIcon,
	MessageSquareIcon,
	PenLineIcon,
	SendIcon,
	StarIcon,
} from "lucide-react";

import type { Today, VisitRow, Wait } from "#/housing/contract";

import { addressOf, useTexts } from "./bits";

type View = Today & { run: LastRun | null };

// two columns of their own height on a desktop; on a phone one list, what is counted after what is to do
const COLUMN = "contents lg:flex lg:min-w-0 lg:flex-col lg:gap-4";

export function TodayScreen({ view }: { view: View }) {
	const started = Boolean(view.steps[0]?.count);
	return (
		<>
			<PageHeader title="Today" />
			<PageBody className="gap-4 lg:gap-4">
				{view.empty ? (
					<>
						{view.moveBy ? <Hero view={view} /> : null}
						<EmptyState
							icon={HouseIcon}
							title="Start with one home"
							description="Paste the link of a home you like, or tell your assistant what you look for."
							action={
								<ButtonLink
									size="lg"
									className="px-5"
									to="/homes"
									search={{ add: true }}
								>
									Add a home
								</ButtonLink>
							}
						/>
						{view.waits.length ? <Waits waits={view.waits} /> : null}
						{view.run ? <ComputerCard run={view.run} /> : null}
					</>
				) : (
					<div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:items-start">
						<div className={COLUMN}>
							<Hero view={view} />
							<Waits waits={view.waits} />
							{started ? (
								<Card
									title="How far your messages go"
									description="Homes, each counted once"
									className="order-2"
								>
									<Funnel steps={view.steps} />
								</Card>
							) : null}
						</div>
						<div className={COLUMN}>
							<Next visits={view.next} today={view.today} />
							{started ? (
								<Card
									title="Your rhythm"
									description="Messages sent and visits, week by week"
									className="order-2"
								>
									<Rhythm weeks={view.weeks} />
								</Card>
							) : null}
							{view.run ? (
								<div className="order-2">
									<ComputerCard run={view.run} />
								</div>
							) : null}
						</div>
					</div>
				)}
			</PageBody>
		</>
	);
}

function Hero({ view }: { view: View }) {
	const t = useTexts();
	const { daysLeft, moveBy } = view;
	return (
		<section
			aria-labelledby="days-left"
			className={cn(SURFACE, "@container flex flex-col gap-3", CARD_PAD)}
		>
			<h2
				id="days-left"
				className="font-medium text-meta text-muted-foreground"
			>
				{moveBy ? `Before ${t.dayLong(moveBy)}` : "Your date"}
			</h2>
			{daysLeft === null ? (
				<div className="flex flex-wrap items-center justify-between gap-3">
					<p className="font-semibold text-figure">Not set</p>
					<ButtonLink variant="outline" to="/settings" hash="search">
						Set your date
					</ButtonLink>
				</div>
			) : (
				<p className="flex flex-wrap items-baseline gap-x-2">
					<span
						className={cn(
							"amount font-semibold text-[length:clamp(3rem,21cqi,6rem)] leading-none tracking-[-0.045em]",
							daysLeft < 0 && "text-negative",
						)}
					>
						{Math.abs(daysLeft)}
					</span>
					<span className="text-body text-muted-foreground">
						{daysLeft < 0
							? `${Math.abs(daysLeft) === 1 ? "day" : "days"} past your date`
							: `${daysLeft === 1 ? "day" : "days"} left`}
					</span>
				</p>
			)}
			{/* nothing was added yet: the card below says how to begin */}
			{view.empty ? null : (
				<>
					<p className="text-pretty text-body">{view.sentence}</p>
					<ButtonLink
						size="lg"
						className="mt-1 self-start px-5"
						to="/homes"
						search={{ add: true }}
					>
						Add a home
					</ButtonLink>
				</>
			)}
		</section>
	);
}

const ICONS: Record<Wait["kind"], LucideIcon> = {
	unsent: SendIcon,
	asked: PenLineIcon,
	visit: CalendarIcon,
	clash: CircleAlertIcon,
	answer: MessageSquareIcon,
	message: MailIcon,
	after: StarIcon,
	same: InfoIcon,
	papers: FileTextIcon,
	unread: LinkIcon,
};
/** Where each thing is settled. */
function placeOf({ kind, about }: Wait) {
	const id = about ?? undefined;
	if (["unsent", "visit", "clash", "after"].includes(kind))
		return { to: "/visits", search: { visit: id } } as const;
	if (kind === "answer" || kind === "message")
		return { to: "/contacts", search: { contact: id } } as const;
	if (kind === "papers") return { to: "/settings", hash: "file" } as const;
	return { to: "/homes", search: { home: id } } as const;
}

function Waits({ waits }: { waits: Wait[] }) {
	return (
		<Card
			title={waits.length ? "Waits for you" : "All calm"}
			className="overflow-hidden"
			bodyClassName={waits.length ? "p-0 sm:p-0" : "pt-0"}
		>
			{waits.length ? (
				<RowList inset={48} insetSm={52}>
					{waits.map((w) => {
						const Icon = ICONS[w.kind];
						return (
							<li key={`${w.kind}-${w.about}-${w.title}`}>
								<Link
									{...placeOf(w)}
									className="pressable flex min-h-13 w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted sm:px-5"
								>
									<Icon
										aria-hidden="true"
										strokeWidth={2.25}
										className={cn(
											"size-5 shrink-0",
											w.kind === "clash" && w.urgent
												? "text-negative"
												: w.urgent
													? "text-caution"
													: "text-muted-foreground",
										)}
									/>
									<span className="flex min-w-0 flex-1 flex-col">
										<span className="text-pretty break-words font-medium text-body leading-snug">
											{w.title}
										</span>
										<span className="text-pretty text-meta text-muted-foreground">
											{w.detail}
										</span>
									</span>
									<ChevronRightIcon
										aria-hidden="true"
										className="size-4 shrink-0 text-muted-foreground"
									/>
								</Link>
							</li>
						);
					})}
				</RowList>
			) : (
				<p className="text-body text-muted-foreground">
					An answer, an offered visit or a clash comes here first.
				</p>
			)}
		</Card>
	);
}

function Next({ visits, today }: { visits: VisitRow[]; today: string }) {
	const t = useTexts();
	const { locale } = useViewer();
	const weekday = (day: string) =>
		new Intl.DateTimeFormat(locale, {
			weekday: "short",
			timeZone: "UTC",
		}).format(new Date(`${day}T00:00:00Z`));
	return (
		<Card
			title="Next visits"
			className="overflow-hidden"
			bodyClassName={visits.length ? "px-0 pt-0 pb-2 sm:px-0 sm:pb-3" : "pt-0"}
		>
			{visits.length ? (
				<RowList insetSm={68}>
					{visits.map((v) => (
						<li key={v.id}>
							<Link
								to="/visits"
								search={{ visit: v.id }}
								className="pressable flex min-h-14 items-center gap-3 px-4 py-2.5 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5"
							>
								<span className="flex w-9 shrink-0 flex-col items-center rounded-xl bg-muted py-1 text-center">
									<span className="font-medium text-caption text-muted-foreground uppercase">
										{weekday(v.day ?? "")}
									</span>
									<span className="amount font-semibold text-meta leading-tight">
										{Number(v.day?.slice(8))}
									</span>
								</span>
								<span className="flex min-w-0 flex-1 flex-col">
									<span className="line-clamp-2 break-words font-medium text-body leading-snug">
										{v.homeName}
									</span>
									<span className="truncate text-meta text-muted-foreground">
										{addressOf(v)}
									</span>
								</span>
								<span className="flex flex-col items-end">
									<span className="amount font-medium text-body">
										{t.time(v.time ?? "")}
									</span>
									{v.day === today ? (
										<span className="text-caption text-muted-foreground">
											Today
										</span>
									) : null}
								</span>
							</Link>
						</li>
					))}
				</RowList>
			) : (
				<div className="flex items-center gap-3 py-3 text-body text-muted-foreground">
					<CalendarIcon className="size-5" aria-hidden="true" />
					No visit agreed yet.
				</div>
			)}
		</Card>
	);
}

/** Every step is a part of the homes written to: a visit may come without a file. */
function Funnel({ steps }: { steps: Today["steps"] }) {
	const { locale } = useViewer();
	return (
		<Steps
			label="From the first message to the visit"
			locale={locale}
			steps={steps.map((s, i) => ({
				id: s.key,
				label: s.label,
				count: s.count,
				...(i > 0 && { of: "written" }),
			}))}
		/>
	);
}

const SERIES = {
	written: { label: "Messages", color: "var(--muted-foreground)" },
	visits: { label: "Visits", color: "var(--chart-1)" },
} satisfies ChartConfig;

function Rhythm({ weeks }: { weeks: Today["weeks"] }) {
	const t = useTexts();
	return (
		<ChartContainer
			config={SERIES}
			className="aspect-auto h-52 w-full"
			aria-label={weeks
				.map(
					(w) =>
						`Week of ${t.day(w.start)}: ${plural(w.written, "message")}, ${plural(w.visits, "visit")}`,
				)
				.join(". ")}
			role="img"
		>
			<BarChart data={weeks} margin={{ left: 0, right: 0, top: 8 }}>
				<XAxis
					dataKey="start"
					tickLine={false}
					axisLine={false}
					interval={0}
					fontSize={11}
					tickFormatter={(day: string) => t.dayShort(day)}
				/>
				<ChartTooltip
					content={
						<ChartTooltipContent
							labelFormatter={(day) =>
								typeof day === "string" ? `Week of ${t.day(day)}` : null
							}
						/>
					}
				/>
				<ChartLegend content={<ChartLegendContent />} />
				<Bar dataKey="written" fill="var(--color-written)" radius={3} />
				<Bar dataKey="visits" fill="var(--color-visits)" radius={3} />
			</BarChart>
		</ChartContainer>
	);
}
