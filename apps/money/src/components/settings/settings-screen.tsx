// Settings: the app's own tabs (Plan | Bank | Zakat), then Alerts and App of the frame. The plan and its
// versions, pay and buffers, the person's own rules; the bank connection, accounts and pockets,
// expected one-offs, manual entries; the zakat settings for someone who follows it. The cards need the
// settings bundle (getSettingsBundle); offline, the frame's own tabs still work.

import {
	SettingsCard,
	SettingsRow,
	SettingsScreen as Frame,
	type SettingsTab,
} from "@lifewright/app/settings";
import { useRouterState } from "@tanstack/react-router";
import {
	CalendarCheckIcon,
	CalendarClockIcon,
	CircleAlertIcon,
} from "lucide-react";
import { CloudOffIcon } from "lucide-react";

import type { MonthKey } from "#/finance/contract";
import { mealVouchersOf } from "#/finance/engine";

import {
	AccountsCard,
	BankCard,
	PayCard,
	PlanCard,
	type SettingsBundle,
	TwiceCard,
} from "./finance-cards";
import { ExpectedCard, ManualCard } from "./one-offs";
import { RulesCard } from "./rules-card";
import { ZakatSettingsCard } from "./zakat-card";

/** the notification kinds of the server (notify.server.ts) */
const KIND_ICONS = {
	alerts: CircleAlertIcon,
	weekly_checkin: CalendarClockIcon,
	monthly_review: CalendarCheckIcon,
};

/** links to a card that is not a tab's name: the tab that holds it */
const ALIASES = {
	pay: "plan",
	rules: "plan",
	notifications: "alerts",
	"push-main": "alerts",
	updates: "app",
};

/** In place of the cards that could not load. */
function Offline({ error }: { error?: string | null }) {
	return (
		<SettingsCard title="Your money settings" footer={error ?? undefined}>
			<SettingsRow
				icon={CloudOffIcon}
				label="Couldn’t load them"
				detail="Plan, accounts and bank settings come back with a connection."
			/>
		</SettingsCard>
	);
}

export function SettingsScreen({
	bundle,
	month,
	bundleError,
}: {
	/** the finance settings; null when they could not load (offline, error) */
	bundle: SettingsBundle | null;
	/** the current budget month */
	month: MonthKey;
	bundleError?: string | null;
}) {
	// back from the bank's consent pages (/settings?bank=…): the Bank tab
	const fromBank = useRouterState({
		select: (s) => /[?&]bank=/.test(s.location.searchStr),
	});
	const offline = <Offline error={bundleError} />;
	const tabs: SettingsTab[] = [
		bundle
			? {
					id: "plan",
					label: "Plan",
					left: (
						<PlanCard
							plans={bundle.plans}
							currentMonth={month}
							mealVouchersCents={mealVouchersOf(bundle.settings, month)}
						/>
					),
					right: (
						<>
							<PayCard settings={bundle.settings} currentMonth={month} />
							<RulesCard settings={bundle.settings} currentMonth={month} />
						</>
					),
				}
			: { id: "plan", label: "Plan", left: offline },
		bundle
			? {
					id: "bank",
					label: "Bank",
					left: (
						<>
							<BankCard bundle={bundle} />
							<TwiceCard twice={bundle.twice} />
							{/* without a bank there is no account to list */}
							{bundle.provider === "none" ? null : (
								<AccountsCard
									accounts={bundle.accounts}
									others={bundle.otherAccounts}
								/>
							)}
						</>
					),
					right: (
						<>
							<ExpectedCard expected={bundle.expected} />
							<ManualCard manual={bundle.manual} />
						</>
					),
				}
			: { id: "bank", label: "Bank", left: offline },
		...(bundle?.shown.zakat
			? [
					{
						id: "zakat",
						label: "Zakat",
						left: <ZakatSettingsCard settings={bundle.settings} />,
						wide: true,
					},
				]
			: []),
	];
	return (
		<Frame
			tabs={tabs}
			firstTab={fromBank ? "bank" : "plan"}
			aliases={ALIASES}
			kindIcons={KIND_ICONS}
			connectorReach="It reads and plans only: nothing can move money."
		/>
	);
}
