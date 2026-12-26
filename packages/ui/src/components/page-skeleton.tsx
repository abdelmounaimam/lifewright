// What a page shows the moment it is tapped, while its code or data is on the way: its real header
// (title, gear, back) and grey blocks in the page's shape. It is the router's default pending
// component (app-router.tsx), so no page is ever without one; a page in the tab bar declares its own
// with its title and shape:
//
//   pendingComponent: () => <PageSkeleton title="Plan" kind="tabs" />
//
// A page with a shape of its own draws it inside, with the same blocks (`SkeletonBlock`, `SkeletonRows`).

import { useRouterState } from "@tanstack/react-router";

import { cn } from "../lib/utils";
import { isActive, useShell } from "./app-shell";
import { CARD_PAD, PageBody, SURFACE } from "./page";
import { PageHeader } from "./page-header";
import { Skeleton } from "./skeleton";

export type PageSkeletonKind = "list" | "tabs" | "hero" | "cards" | "table";

const COLUMNS =
	"grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-5";

/** An empty card; its height is a class. */
export function SkeletonBlock({ className }: { className?: string }) {
	return <div className={cn(SURFACE, "p-5", className)} aria-hidden="true" />;
}

/** Rows of a list, in a card. */
export function SkeletonRows({ count }: { count: number }) {
	return (
		<div className={cn(SURFACE, "flex flex-col gap-4 p-5")}>
			{Array.from({ length: count }, (_, i) => (
				<div key={i} className="flex items-center gap-3">
					<Skeleton className="size-10 rounded-xl" />
					<div className="flex flex-1 flex-col gap-2">
						<Skeleton className="h-3.5 w-1/2" />
						<Skeleton className="h-3 w-1/3" />
					</div>
					<Skeleton className="h-4 w-14" />
				</div>
			))}
		</div>
	);
}

function Shape({ kind }: { kind: PageSkeletonKind }) {
	if (kind === "hero")
		return (
			<>
				<div className={cn(SURFACE, "flex flex-col gap-6", CARD_PAD)}>
					<Skeleton className="h-4 w-32" />
					<Skeleton className="h-20 w-48 sm:h-24" />
					<Skeleton className="h-2.5 w-full" />
				</div>
				<div className={COLUMNS}>
					<SkeletonBlock className="h-40" />
					<SkeletonRows count={3} />
				</div>
			</>
		);
	if (kind === "cards")
		return (
			<>
				<div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
					{[0, 1, 2, 3].map((i) => (
						<SkeletonBlock key={i} className="h-24" />
					))}
				</div>
				<div className={COLUMNS}>
					<SkeletonBlock className="h-64" />
					<SkeletonBlock className="h-64" />
				</div>
			</>
		);
	if (kind === "table")
		return (
			<>
				<Skeleton className="h-11 w-full rounded-full" />
				<SkeletonRows count={8} />
			</>
		);
	return (
		<>
			{kind === "tabs" ? (
				<Skeleton className="-mb-2 h-11 w-full rounded-full" />
			) : null}
			<div className={COLUMNS}>
				<SkeletonRows count={6} />
				<div className="flex flex-col gap-4">
					<SkeletonBlock className="h-44" />
					<SkeletonBlock className="h-40" />
				</div>
			</div>
		</>
	);
}

export function PageSkeleton({
	title,
	kind = "list",
	children,
}: {
	/** the page's title; left out, the label of the section the address is in */
	title?: string;
	kind?: PageSkeletonKind;
	/** in place of `kind` */
	children?: React.ReactNode;
}) {
	const shell = useShell();
	const path = useRouterState({ select: (s) => s.location.pathname });
	const onSettings = shell.settings !== null && isActive(shell.settings, path);
	const section = onSettings
		? shell.settings
		: shell.nav.find((item) => isActive(item, path));
	const name = title ?? section?.label;
	return (
		<div data-page-skeleton>
			<PageHeader
				title={name ?? <Skeleton className="h-6 w-32" aria-hidden="true" />}
				description={<Skeleton className="h-4 w-48" />}
				back={onSettings}
				settings={!onSettings}
			/>
			<PageBody>
				<p className="sr-only" aria-live="polite">
					Loading {name ?? "the page"}
				</p>
				{children ?? <Shape kind={kind} />}
			</PageBody>
		</div>
	);
}
