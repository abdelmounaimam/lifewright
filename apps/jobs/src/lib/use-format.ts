// The formats of the person looking at the screen.

import { useViewer } from "@lifewright/app/screen";
import { useMemo } from "react";

import { formatFor } from "./format";

export function useFormat() {
	const { locale, currency } = useViewer();
	return useMemo(() => formatFor({ locale, currency }), [locale, currency]);
}
