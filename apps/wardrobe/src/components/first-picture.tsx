import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Link } from "@lifewright/ui/link";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { useState } from "react";

import { useMonthLimit } from "#/components/month-limit";
import { AdultBox, GenderChoice } from "#/components/profile/profile-fields";
import { SheetTitle } from "#/components/sheet-title";
import type { Gender, Money, Profile } from "#/lib/contract";
import { useMoney, useProfile } from "#/lib/data";
import {
	changeChoices,
	changeProfile,
	confirmAdult,
} from "#/profile/profile.functions";

/**
 * What is still unknown and that a picture needs. `forOther`: made of someone they dress, who said the rest for
 * themselves.
 */
export const beforePicture = (
	money: Money,
	profile: Profile,
	forOther: boolean,
) => ({
	limit: money.limitUsd === null,
	who: !forOther && profile.gender === null,
	adult: !forOther && profile.adultDay === null,
});

/**
 * Before the first picture, once: what nobody has said yet and that a picture needs. How much a month may cost, who is
 * in it, and that they are an adult. Then the picture that was asked for is made.
 */
export function FirstPicture({
	forOther,
	onClose,
	onReady,
}: {
	forOther: boolean;
	onClose: () => void;
	onReady: () => void;
}) {
	const money = useMoney();
	const profile = useProfile();
	// what it asks is settled when it opens: a field does not leave under the finger once it is written
	const [asks] = useState(() => beforePicture(money, profile, forOther));
	const { formRef, field, read } = useMonthLimit();
	const [gender, setGender] = useState<Gender | null>(null);
	const [adult, setAdult] = useState(false);
	const { run, busy } = useWrite();
	const ready = (!asks.who || gender !== null) && (!asks.adult || adult);

	const go = async () => {
		const monthlyLimitUsd = asks.limit ? read() : null;
		if (asks.limit && monthlyLimitUsd === null) return;
		const done = await run(async () => {
			if (monthlyLimitUsd !== null)
				await changeChoices({ data: { monthlyLimitUsd } });
			if (asks.who) await changeProfile({ data: { gender } });
			if (asks.adult) await confirmAdult({ data: { agreed: true } });
			return true;
		});
		if (done) onReady();
	};

	return (
		<ResponsiveSheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={<SheetTitle>Before the first picture</SheetTitle>}
			description="Asked once. Nothing is made, nor paid, before you say it."
			footer={
				<Button
					size="lg"
					disabled={!ready || busy}
					onClick={() => void go()}
					className="h-12 w-full pointer-coarse:h-12"
				>
					Keep this, and make the picture
				</Button>
			}
		>
			<div ref={formRef} className="flex flex-col gap-8 pb-2">
				{asks.limit && field}
				{asks.who && (
					<GenderChoice
						label="In the picture you are"
						hint="The image service is told who to draw. The clothes you look at do not say it: anyone can look at both sides."
						value={gender}
						onChange={setGender}
					/>
				)}
				{asks.adult && <AdultBox checked={adult} onChange={setAdult} />}
				{!forOther && profile.mode === "mannequin" && (
					<p className="text-xs text-muted-foreground">
						Without a photo of you, the outfit is drawn on a mannequin.{" "}
						<Link
							to="/profile"
							className="text-foreground underline underline-offset-2"
						>
							Add photos first
						</Link>
					</p>
				)}
			</div>
		</ResponsiveSheet>
	);
}
