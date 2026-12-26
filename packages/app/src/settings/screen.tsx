// Settings, in tabs at every width: the app's own tabs first, then Alerts (this device's notifications,
// what the account may be told) and App (updates, appearance, account, the connector). Two columns per
// tab on a desktop, one on a phone. src/routes/_app/settings.tsx:
//
//   <SettingsScreen tabs={[{ id: "log", label: "Log", left: <GoalCard … /> }]} />
//
// A form in a card registers its edit with useDraft: the screen shows one save bar for all of them.

import { Button } from "@lifewright/ui/button";
import { PageHeader } from "@lifewright/ui/page-header";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { Segmented } from "@lifewright/ui/segmented";
import { UserIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

import { forgetViewer } from "../client/device";
import { forgetDevicePush, useNotifications } from "../client/push";
import { clearPageCaches } from "../client/reads";
import { useViewer } from "../client/viewer";
import { APP } from "../identity";
import { SettingsCard, SettingsRow } from "./card";
import { ConnectorCard } from "./connector-card";
import { NotificationKindsCard } from "./notification-kinds-card";
import { NotificationsCard } from "./notifications-card";
import { UnsavedProvider } from "./unsaved";
import { UpdatesCard } from "./updates-card";

const THEMES = [
	{ value: "system", label: "System" },
	{ value: "light", label: "Light" },
	{ value: "dark", label: "Dark" },
] as const;

/** Light, dark or the device's own. */
function ThemeCard() {
	const { theme, setTheme } = useTheme();
	// the theme is only known in the browser (next-themes reads it after the first render)
	const [mounted, setMounted] = useState(false);
	useEffect(() => setMounted(true), []);
	const current = mounted ? (theme ?? "system") : null;
	return (
		<SettingsCard title="Appearance">
			<div className="px-4 pt-2 pb-4">
				<Segmented
					name="theme"
					label="Theme"
					value={THEMES.find((t) => t.value === current)?.value ?? null}
					onChange={setTheme}
					options={THEMES}
				/>
			</div>
		</SettingsCard>
	);
}

/** Who is signed in, and signing out (this device also stops getting notifications). */
function AccountCard() {
	const { label } = useViewer();
	const [leaving, setLeaving] = useState(false);
	const [error, setError] = useState("");
	const signOut = async () => {
		if (leaving) return;
		setLeaving(true);
		setError("");
		// first this device's notifications (the server needs the session for it, best effort offline),
		// then the session, then the pages kept for offline
		await forgetDevicePush();
		let ended = false;
		try {
			const res = await fetch("/api/access", { method: "DELETE" });
			ended = res.ok;
		} catch {}
		// even when the session could not end (offline), this device stops showing the data offline
		await clearPageCaches();
		forgetViewer();
		if (ended) {
			window.location.assign("/signin");
			return;
		}
		setError(
			"Couldn’t sign out: no connection. Notifications are off and nothing is kept for offline on this device. Try again with a connection.",
		);
		setLeaving(false);
	};
	return (
		<SettingsCard
			title="Account"
			footer={error || undefined}
			footerTone={error ? "caution" : undefined}
		>
			{/* one row: who is signed in, and the way out (quiet, red) */}
			<SettingsRow
				icon={UserIcon}
				label={label ? `Signed in as ${label}` : "Signed in, offline"}
				control={
					<Button
						variant="quiet"
						size="sm"
						className="-mr-2 text-destructive hover:bg-destructive/8 active:bg-destructive/10 dark:text-destructive"
						disabled={leaving}
						data-agent-confirm={`Signs out of ${APP.name} on this device`}
						onClick={() => void signOut()}
					>
						{leaving ? "Signing out…" : "Sign out"}
					</Button>
				}
			/>
		</SettingsCard>
	);
}

/** A tab of the app's own: its cards, in two columns on a desktop. */
export type SettingsTab = {
	/** lower case, in the address: /settings#log */
	id: string;
	label: string;
	left: React.ReactNode;
	right?: React.ReactNode;
};

export function SettingsScreen({
	tabs = [],
	alerts,
	app,
}: {
	/** the app's own tabs, before the common ones */
	tabs?: readonly SettingsTab[];
	/** more cards in the Alerts tab: the time of a reminder */
	alerts?: React.ReactNode;
	/** more cards in the App tab: an export, the sources */
	app?: React.ReactNode;
}) {
	// one look at notifications for both cards: this device's switch, and whether the server sends any
	const n = useNotifications();
	const all: SettingsTab[] = [
		...tabs,
		{
			id: "alerts",
			label: "Alerts",
			left: (
				<>
					<NotificationsCard n={n} />
					{alerts}
				</>
			),
			right: <NotificationKindsCard n={n} />,
		},
		{
			id: "app",
			label: "App",
			left: (
				<>
					<UpdatesCard />
					<ThemeCard />
					<AccountCard />
				</>
			),
			right: (
				<>
					<ConnectorCard />
					{app}
				</>
			),
		},
	];
	const [tab, setTab] = useScreenTab(
		"settings",
		all.map((t) => t.id),
		all[0].id,
	);
	return (
		// an edit survives a tab change (one save bar for the screen) and asks before leaving Settings
		<UnsavedProvider
			onShowTab={setTab}
			// ScreenTabs marks each trigger with data-tab, inside the list named by its label
			tabSelector={(t) => `[aria-label="Settings sections"] [data-tab="${t}"]`}
		>
			<PageHeader title="Settings" back settings={false} />
			<ScreenTabs
				tabs={all.map((t) => ({ value: t.id, label: t.label }))}
				value={tab}
				onChange={setTab}
				label="Settings sections"
				// the page's spacing: closer to the header than its bottom gap, and the cards' gap below
				className="-mt-2.5 gap-6"
			>
				{all.map((t) => (
					<ScreenTabPanel
						key={t.id}
						value={t.id}
						// 16 px between cards on both widths: every card carries its title inside, so the two
						// columns of a desktop start level
						className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8 lg:gap-y-4"
					>
						<div className="flex min-w-0 flex-col gap-4">{t.left}</div>
						{t.right ? (
							<div className="flex min-w-0 flex-col gap-4">{t.right}</div>
						) : null}
					</ScreenTabPanel>
				))}
			</ScreenTabs>
		</UnsavedProvider>
	);
}
