// The formats of the person looking at the screen.

import { dayIn } from "@lifewright/app/dates";
import { useViewer } from "@lifewright/app/screen";
import { useMemo } from "react";

import { formatFor } from "./format";

export function useFormat() {
	const { locale, currency, timeZone } = useViewer();
	const today = dayIn(timeZone);
	return useMemo(
		() => formatFor({ locale, currency, today }),
		[locale, currency, today],
	);
}
