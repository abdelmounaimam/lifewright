import { dayIn } from "@lifewright/app/dates";
import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
	useViewer,
} from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { isCategoryCode } from "#/bank/categorize";
import { ActivityScreen } from "#/components/finance/activity/activity-screen";
import { ScreenSkeleton } from "#/components/finance/skeleton";
import type { EnvelopeId, TransactionQuery } from "#/finance/contract";
import { ENVELOPE_IDS } from "#/finance/envelopes";
import {
	getSettingsBundle,
	listTransactions,
} from "#/server/finance/api.functions";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The filters live in the URL (shareable, back button, a nudge can link to "to review"). */
type Search = {
	q?: string;
	envelope?: string;
	category?: string;
	account?: string;
	from?: string;
	to?: string;
	min?: number;
	max?: number;
	toReview?: 1;
};

function toQuery(s: Search): TransactionQuery {
	return {
		q: s.q,
		envelope: s.envelope as EnvelopeId | "none" | undefined,
		category: s.category && isCategoryCode(s.category) ? s.category : undefined,
		accountId: s.account,
		from: s.from,
		to: s.to,
		minCents: s.min,
		maxCents: s.max,
		toReview: s.toReview ? true : undefined,
	};
}

function toSearch(q: TransactionQuery): Search {
	const s: Search = {};
	if (q.q) s.q = q.q;
	if (q.envelope) s.envelope = q.envelope;
	if (q.category) s.category = q.category;
	if (q.accountId) s.account = q.accountId;
	if (q.from) s.from = q.from;
	if (q.to) s.to = q.to;
	if (q.minCents !== undefined) s.min = q.minCents;
	if (q.maxCents !== undefined) s.max = q.maxCents;
	if (q.toReview) s.toReview = 1;
	return s;
}

const cents = (v: unknown) => {
	const n =
		typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
	return Number.isInteger(n) && n >= 0 ? n : undefined;
};

export const Route = createFileRoute("/_app/transactions")({
	head: pageHead("Activity"),
	validateSearch: (s: Record<string, unknown>): Search => {
		const str = (v: unknown, max = 100) =>
			typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;
		const envelope = str(s.envelope);
		const category = str(s.category);
		const from = str(s.from);
		const to = str(s.to);
		return {
			q: str(s.q),
			envelope:
				envelope &&
				(envelope === "none" || (ENVELOPE_IDS as string[]).includes(envelope))
					? envelope
					: undefined,
			category: category && isCategoryCode(category) ? category : undefined,
			account: str(s.account, 200),
			from: from && DAY.test(from) ? from : undefined,
			to: to && DAY.test(to) ? to : undefined,
			min: cents(s.min),
			max: cents(s.max),
			toReview:
				s.toReview === 1 || s.toReview === "1" || s.toReview === true
					? 1
					: undefined,
		};
	},
	loaderDeps: ({ search }) => search,
	loader: async ({ deps }) => {
		const [page, bundle] = await Promise.all([
			cachedRead(`activity:${JSON.stringify(deps)}`, () =>
				listTransactions({ data: toQuery(deps) }),
			),
			cachedRead("settings", () => getSettingsBundle()),
		]);
		const asOf = cachedAt(page);
		return {
			page,
			accounts: [...bundle.accounts, ...bundle.otherAccounts],
			asOf,
			fromCache: asOf !== undefined,
		};
	},
	// shown on arrival only: a new search or filter keeps the screen (and the search field's focus)
	pendingComponent: () => <ScreenSkeleton title="Activity" kind="activity" />,
	errorComponent: (p) => <ScreenError {...p} title="Activity" />,
	component: Activity,
});

function Activity() {
	const { page, accounts } = Route.useLoaderData();
	const search = Route.useSearch();
	const { timeZone } = useViewer();
	const navigate = Route.useNavigate();
	return (
		<ActivityScreen
			page={page}
			query={toQuery(search)}
			accounts={accounts}
			today={dayIn(timeZone)}
			// a new search or filter keeps the scroll (and the search field in view)
			onQuery={(q) =>
				void navigate({
					search: toSearch(q),
					replace: true,
					resetScroll: false,
					// keep the cross tab "from" label: a filter must not drop the way back
					state: (prev) => prev,
				})
			}
		/>
	);
}
