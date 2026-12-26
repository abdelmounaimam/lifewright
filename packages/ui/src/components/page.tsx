// Layout pieces for the screens inside an AppShell, so every page lays out the same way on a phone (one
// column) and on a desktop (a real multi-column grid, not a stretched phone). Typical page:
//
//   <PageHeader title="Overview" description="…" />
//   <PageBody>
//     <Grid cols={3}> <StatCard …/> <StatCard …/> <StatCard …/> </Grid>
//     <MainAside main={<Card>…</Card>} aside={<Card>…</Card>} />
//     <Section title="Recent" action={<Button …/>}> … </Section>
//   </PageBody>

import { cn } from "../lib/utils";

/** The vertical rhythm between a page's blocks. */
export function PageBody({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("flex flex-col gap-6 lg:gap-8", className)}>
			{children}
		</div>
	);
}

const COLS = {
	2: "grid-cols-1 sm:grid-cols-2",
	3: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
	// figures (StatCard): two up already on a phone
	4: "grid-cols-2 xl:grid-cols-4",
} as const;

/** Equal columns: `cols` on a desktop, fewer below (4 stays two up on a phone, for StatCards). */
export function Grid({
	cols = 3,
	children,
	className,
}: {
	cols?: keyof typeof COLS;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("grid gap-3 sm:gap-4 lg:gap-5", COLS[cols], className)}>
			{children}
		</div>
	);
}

/** A wide main column and a side column on desktop (the side drops below on smaller screens). */
export function MainAside({
	main,
	aside,
	className,
}: {
	main: React.ReactNode;
	aside: React.ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]",
				className,
			)}
		>
			<div className="flex min-w-0 flex-col gap-4 lg:gap-5">{main}</div>
			<div className="flex min-w-0 flex-col gap-4 lg:gap-5">{aside}</div>
		</div>
	);
}

/** A titled block of a page, with an optional action on the right of its title. */
export function Section({
	title,
	action,
	children,
	className,
}: {
	title: string;
	action?: React.ReactNode;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<section className={cn("flex flex-col gap-3", className)}>
			<div className="flex min-h-8 items-center justify-between gap-3">
				<h2 className="font-semibold text-body tracking-tight">{title}</h2>
				{action}
			</div>
			{children}
		</section>
	);
}

/** The app's card surface (same as <Card>, for plain blocks). */
export const SURFACE =
	"rounded-2xl bg-card ring-1 ring-border shadow-[var(--shadow-card)]";

/** The one card padding: 16 px on a phone, 20 px from 640 px, on every card (Card, a hero, plain
 *  SURFACE blocks). No bigger step on a desktop, so a hero and the cards beside it line up. */
export const CARD_PAD = "p-4 sm:p-5";
/** The same, sideways only (a card whose rows run edge to edge but whose text lines up with the rest). */
export const CARD_PAD_X = "px-4 sm:px-5";
