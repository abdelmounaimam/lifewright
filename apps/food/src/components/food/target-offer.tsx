// A first target, offered on Today to someone who gave their weight, height and age and has none: one tap to
// take it, one to leave it. It says that it is an estimate, and what it is not made for. Whatever they
// choose, it does not come back here; Settings still has it.

import { Button } from "@lifewright/ui/button";
import { CARD_PAD, SURFACE } from "@lifewright/ui/page";
import { cn } from "@lifewright/ui/utils";

import { NOT_COVERED } from "#/food/engine/start";
import { useFormat } from "#/lib/use-format";

import { useFood, useWrite } from "./actions";

export function TargetOffer({ kcal }: { kcal: number }) {
	const { aboutEnergy, fmtAbout, kcalFrom } = useFormat();
	const svc = useFood();
	const { run, busy } = useWrite();
	const decide = (target: number | null, success: string) =>
		void run(() => svc.updateSettings({ targets: { kcal: target } }), {
			success,
		});
	return (
		<section
			aria-label="A target to start from"
			className={cn(SURFACE, CARD_PAD, "flex flex-col gap-3")}
		>
			<div className="flex flex-col gap-0.5">
				<h2 className="font-semibold text-body">
					A target to start from:{" "}
					<span className="amount">{fmtAbout(kcal)}</span> a day
				</h2>
				<p className="text-pretty text-meta text-muted-foreground">
					An estimate, from your weight, height and age. After a few weeks of
					logging, Progress reads it from your own figures. {NOT_COVERED}
				</p>
			</div>
			<div className="flex flex-wrap gap-2">
				<Button
					size="lg"
					disabled={busy}
					// the figure they just read, not the one behind it
					onClick={() =>
						decide(kcalFrom(aboutEnergy(kcal)), "Your target, from today")
					}
				>
					Use it
				</Button>
				<Button
					size="lg"
					variant="outline"
					disabled={busy}
					onClick={() => decide(null, "No target. You find it in Settings")}
				>
					Leave it
				</Button>
			</div>
		</section>
	);
}
