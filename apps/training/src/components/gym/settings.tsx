// The app's own settings, in one tab: the plan in use, the sound of the rest timer, the logbook's copies
// and where the coach's answers come from. Notifications, appearance, updates, the connector and signing
// out are the frame's.

import {
	SettingsCard,
	SettingsRow,
	SettingsScreen,
} from "@lifewright/app/settings";
import { Button } from "@lifewright/ui/button";
import { SwitchControl } from "@lifewright/ui/switch";
import { cn } from "@lifewright/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import {
	CloudIcon,
	InfoIcon,
	ListChecksIcon,
	MessageCircleIcon,
	TimerIcon,
	Volume2Icon,
} from "lucide-react";
import { useId, useState } from "react";

import { HowItWorks } from "#/components/how-it-works";
import { cleanName, NO_PLAN } from "#/gym/program";
import {
	flushBeforeSignOut,
	forgetOwnerOnDevice,
	type SyncState,
	setRestSound,
	syncNow,
	useBook,
	useLocalOk,
	useSync,
} from "#/gym/store";
import { planOf } from "#/gym/types";
import { useCoach } from "#/lib/coach";

function syncText(sync: SyncState, localOk: boolean) {
	if (!localOk) return "Not saved on this phone";
	switch (sync) {
		case "auth":
			return "Signed out";
		case "saving":
			return "Saving…";
		case "saved":
			return "Up to date";
		case "offline":
			return "Offline, saved on this phone";
		case "error":
			return "Not uploaded yet";
		default:
			return "Checking…";
	}
}

function TrainingCard() {
	const id = useId();
	const book = useBook();
	const navigate = useNavigate();
	const plan = planOf(book);
	return (
		<SettingsCard title="Training">
			<SettingsRow
				icon={ListChecksIcon}
				label="Plan in use"
				detail={plan ? cleanName(plan.name) : NO_PLAN}
				onClick={() => void navigate({ to: "/plan", hash: "plans" })}
			/>
			<SettingsRow
				icon={Volume2Icon}
				label="Rest timer sound"
				htmlFor={id}
				control={
					<SwitchControl
						id={id}
						checked={book.settings.restSound !== false}
						onCheckedChange={(next) => setRestSound(next)}
						className="data-checked:bg-success-fill"
					/>
				}
			/>
		</SettingsCard>
	);
}

function SyncCard() {
	const sync = useSync();
	const localOk = useLocalOk();
	const bad = !localOk || sync === "error" || sync === "auth";
	return (
		<SettingsCard
			title="Sync"
			footer="Every set is saved on this phone first, then copied to the server, so the gym’s signal never loses one."
		>
			<SettingsRow
				icon={CloudIcon}
				label="Logbook"
				detail={
					<output className={cn(bad && "text-caution")}>
						{syncText(sync, localOk)}
					</output>
				}
				control={
					<Button
						variant="quiet"
						size="sm"
						className="-mr-2"
						// not disabled: the focus stays on it while it saves
						aria-disabled={sync === "saving" || undefined}
						onClick={() => {
							if (sync === "saving") return;
							if (sync === "auth") window.location.reload();
							else syncNow();
						}}
					>
						{sync === "auth" ? "Sign in again" : "Sync now"}
					</Button>
				}
			/>
		</SettingsCard>
	);
}

function CoachCard() {
	const { held, name } = useCoach();
	const [open, setOpen] = useState(false);
	return (
		<>
			<SettingsCard
				title="Coach"
				footer={
					held
						? `Answers come only from what the app holds of ${name}. They have no part in this app. It can make mistakes, and is not medical advice. Your chats stay on this phone.`
						: "The app holds nobody’s words yet, so no advice is said to come from someone."
				}
			>
				<SettingsRow
					icon={InfoIcon}
					label="How it works"
					onClick={() => setOpen(true)}
				/>
			</SettingsCard>
			<HowItWorks open={open} onOpenChange={setOpen} />
		</>
	);
}

/** What an app that keeps the logbook on the phone does around signing out: the sets not sent yet go
 * first, then this device forgets the person (their logbook, conversations and drafts). */
const AROUND_SIGN_OUT = {
	before: flushBeforeSignOut,
	after: forgetOwnerOnDevice,
};

export function Settings() {
	return (
		<SettingsScreen
			tabs={[
				{
					id: "training",
					label: "Training",
					left: (
						<>
							<TrainingCard />
							<SyncCard />
						</>
					),
					right: <CoachCard />,
				},
			]}
			kindIcons={{ rest: TimerIcon, coach: MessageCircleIcon }}
			connectorReach="read your plan, your log and your progress, log sets while you train, and propose or change a plan once you agree"
			signOut={AROUND_SIGN_OUT}
		/>
	);
}
