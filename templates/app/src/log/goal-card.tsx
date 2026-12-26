// A card in Settings. The edit is a draft until the person saves: useDraft shows the screen's one save
// bar and asks before they leave with a change.

import { useWrite } from "@lifewright/app/screen";
import { SettingsCard, SettingsRow, useDraft } from "@lifewright/app/settings";
import { Input } from "@lifewright/ui/input";
import { TargetIcon } from "lucide-react";
import { useState } from "react";

import { goalSchema } from "./contract";
import { setGoal } from "./log.functions";

export function GoalCard({ goal }: { goal: number }) {
	const { run, busy } = useWrite();
	const [typed, setTyped] = useState<string | null>(null);
	const value = typed ?? String(goal);
	const parsed = goalSchema.safeParse(Number(value));

	useDraft("goal", {
		tab: "log",
		label: "Lines a day",
		dirty: value !== String(goal),
		busy,
		save: () => {
			if (!parsed.success) return false;
			void run(() => setGoal({ data: { goal: parsed.data } }), {
				success: "Saved",
			}).then(() => setTyped(null));
			return true;
		},
		discard: () => setTyped(null),
	});

	return (
		<SettingsCard
			title="Goal"
			footer={parsed.success ? undefined : "A number from 1 to 20."}
			footerTone={parsed.success ? undefined : "caution"}
		>
			<SettingsRow
				icon={TargetIcon}
				label="Lines a day"
				htmlFor="goal"
				control={
					<Input
						id="goal"
						inputMode="numeric"
						value={value}
						onChange={(e) => setTyped(e.target.value)}
						aria-invalid={!parsed.success || undefined}
						className="w-16 text-right"
					/>
				}
			/>
		</SettingsCard>
	);
}
