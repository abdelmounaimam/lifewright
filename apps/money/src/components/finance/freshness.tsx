// What the numbers rest on: the last sync and the state of the bank link; without a bank, what the person
// told and wrote; on the demo, a badge that explains itself. Rendered after mount for the relative time (the server would say "just now" forever).

import { ButtonBase } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { cn } from "@lifewright/ui/utils";
import {
	FlaskConicalIcon,
	PenLineIcon,
	RefreshCwIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { Consent } from "#/bank/types";
import type { TodayView } from "#/finance/contract";
import { timeAgo } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

export function DemoBadge({ className }: { className?: string }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<ButtonBase
				type="button"
				onClick={() => setOpen(true)}
				aria-haspopup="dialog"
				className={cn(
					// small to look at, 44 px to a finger
					"pressable relative inline-flex h-6 items-center gap-1 rounded-full bg-primary-soft px-2 font-medium text-caption text-primary-strong after:absolute after:-inset-x-1 after:-inset-y-2.5",
					className,
				)}
			>
				<FlaskConicalIcon className="size-3.5" aria-hidden="true" />
				Demo data
			</ButtonBase>
			<ResponsiveSheet
				open={open}
				onOpenChange={setOpen}
				title="This is a demo"
			>
				<div className="flex flex-col gap-3 text-pretty text-body text-muted-foreground">
					<p>
						The pay, the home, the accounts and every line here are invented.
						They are nobody’s money: look around, change things, nothing counts.
					</p>
					<p>
						A copy of your own never shows them. It starts from what you say
						about yourself and what you write, and later from your bank, if you
						connect it. Ask your assistant to set it up for you.
					</p>
				</div>
			</ResponsiveSheet>
		</>
	);
}

function useNow(every = 60_000) {
	const [now, setNow] = useState<number | null>(null);
	useEffect(() => {
		setNow(Date.now());
		const t = setInterval(() => setNow(Date.now()), every);
		return () => clearInterval(t);
	}, [every]);
	return now;
}

/** The same line for somebody without a bank. */
export function FromWritten({ written }: { written: TodayView["written"] }) {
	const { formatWeekday } = useFormat();
	// an answer kept on the device by an older version has only the last line of the month
	const last = written.lastWord ?? written.lastDay;
	return (
		<span className="inline-flex items-center gap-1.5">
			<PenLineIcon className="size-3.5" aria-hidden="true" />
			From what you told and wrote
			{last ? (
				<span className="text-subtle-foreground">
					· last {formatWeekday(last)}
				</span>
			) : null}
		</span>
	);
}

export function Freshness({
	lastSyncAt,
	consent,
	stale,
	isDemo,
	className,
}: {
	lastSyncAt: string | null;
	consent: Consent;
	stale: boolean;
	isDemo: boolean;
	className?: string;
}) {
	const { formatDay } = useFormat();
	const now = useNow();
	const expiring =
		consent.status === "expiring" || consent.status === "expired";
	return (
		<span
			className={cn(
				"inline-flex flex-wrap items-center gap-x-2 gap-y-1",
				className,
			)}
		>
			<span
				className={cn(
					"inline-flex items-center gap-1.5",
					stale && "text-caution",
				)}
			>
				{stale ? (
					<TriangleAlertIcon className="size-3.5" aria-hidden="true" />
				) : (
					<RefreshCwIcon className="size-3.5" aria-hidden="true" />
				)}
				{lastSyncAt
					? `Synced ${now === null ? "recently" : timeAgo(lastSyncAt, now)}`
					: "Not synced yet"}
				{consent.aspsp ? (
					<span className="text-subtle-foreground">· {consent.aspsp.name}</span>
				) : null}
			</span>
			{expiring ? (
				<Link
					to="/settings"
					className="inline-flex items-center gap-1 text-caution underline-offset-2 hover:underline"
				>
					{consent.status === "expired"
						? "Bank link expired: reconnect"
						: `Bank link ends ${consent.validUntil ? formatDay(consent.validUntil.slice(0, 10)) : "soon"}`}
				</Link>
			) : null}
			{isDemo ? <DemoBadge /> : null}
		</span>
	);
}
