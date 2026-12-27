// Everything that makes a picture goes through here: its price is on the button, the month has a limit, two taps make
// one picture, and none is made before they said how much a month may cost and that they are an adult.

import { useWrite } from "@lifewright/app/screen";
import { Link } from "@lifewright/ui/link";
import { type ReactNode, useRef, useState } from "react";

import { beforePicture, FirstPicture } from "#/components/first-picture";
import type { Money, Quality } from "#/lib/contract";
import { useDressingFor, useMoney, useProfile } from "#/lib/data";
import { useFormat } from "#/lib/format";

/** Why a picture of this price cannot be asked for now; null: it can. No limit yet is no refusal: the tap asks it. */
export const refusal = (money: Money, price: number | null) =>
	!money.on
		? "off"
		: price === null
			? "unable"
			: money.leftUsd !== null && price > money.leftUsd + 1e-9
				? "limit"
				: null;

export function useMaking() {
	const money = useMoney();
	const profile = useProfile();
	const dressing = useDressingFor();
	const { run } = useWrite();
	const [busy, setBusy] = useState(false);
	const locked = useRef(false);
	const [asking, setAsking] = useState<(() => void) | null>(null);

	/** Runs the write once, however many taps. Gives what the server answered, or undefined when it refused. */
	const once = async <T,>(
		write: () => Promise<T>,
		options?: Parameters<typeof run<T>>[1],
	): Promise<T | undefined> => {
		if (locked.current) return undefined;
		locked.current = true;
		setBusy(true);
		try {
			return await run(write, options);
		} finally {
			locked.current = false;
			setBusy(false);
		}
	};
	/** The same for what makes a picture: what it needs and that nobody said yet is asked first (FirstPicture). */
	const make = <T,>(
		write: () => Promise<T>,
		then: (made: T) => void = () => {},
	) => {
		const go = () =>
			void once(write).then((made) => made !== undefined && then(made));
		const asks = beforePicture(money, profile, dressing !== null);
		if (Object.values(asks).some(Boolean)) setAsking(() => go);
		else go();
	};

	const dialog = asking && (
		<FirstPicture
			forOther={dressing !== null}
			onClose={() => setAsking(null)}
			onReady={() => {
				setAsking(null);
				asking();
			}}
		/>
	);
	return {
		money,
		busy,
		once,
		make,
		/** rendered once by the screen */
		dialog: dialog as ReactNode,
		priceOf: (quality: Quality) => money.priceUsd[quality],
	};
}

/** Under a button that makes a picture: what is left this month, or why there is none. */
export function MakingNote({
	price,
	className = "text-xs text-muted-foreground",
}: {
	/** in dollars; null: this service cannot do it */
	price: number | null;
	className?: string;
}) {
	const money = useMoney();
	const { usd, usdLeft } = useFormat();
	const why = refusal(money, price);
	const settings = (
		<Link
			to="/settings"
			hash="pictures"
			className="underline underline-offset-4 hover:text-foreground"
		>
			Settings
		</Link>
	);
	if (why === "off")
		return (
			<p className={className}>
				No key for pictures yet, so an outfit is laid flat. How to add one:{" "}
				{settings}.
			</p>
		);
	if (why === "unable")
		return (
			<p className={className}>
				The image service of this copy cannot change one piece in a picture.
			</p>
		);
	const { leftUsd, limitUsd } = money;
	if (leftUsd === null || limitUsd === null)
		return (
			<p className={className}>
				On your own key. You say how much a month may cost before the first one.
			</p>
		);
	if (why === "limit")
		return (
			<p className={className}>
				{leftUsd > 0
					? `${usdLeft(leftUsd)} left this month`
					: "This month is at its limit"}
				, of {usd(limitUsd)}. You can raise it in {settings}.
			</p>
		);
	return (
		<p className={className}>
			{money.mock
				? "Drawn by the app for trying the screens, nothing is billed. "
				: "On your own key. "}
			{usdLeft(leftUsd)} left this month.
		</p>
	);
}
