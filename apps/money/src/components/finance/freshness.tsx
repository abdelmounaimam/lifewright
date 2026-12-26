// How fresh the numbers are: last sync, the bank link's state, and a "Demo data" badge with the mock
// provider. Rendered after mount for the relative time (the server would say "just now" forever).

import { Link } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";
import {
	FlaskConicalIcon,
	RefreshCwIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { Consent } from "#/bank/types";
import { timeAgo } from "#/lib/money";
import { useFormat } from "#/lib/use-format";

export function DemoBadge({ className }: { className?: string }) {
	return (
		<span
			title="The bank is simulated: numbers are realistic but not yours"
			className={cn(
				"inline-flex h-6 items-center gap-1 rounded-full bg-primary-soft px-2 font-medium text-caption text-primary-strong",
				className,
			)}
		>
			<FlaskConicalIcon className="size-3.5" aria-hidden="true" />
			Demo data
		</span>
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
