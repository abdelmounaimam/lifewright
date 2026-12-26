// The formats of the person looking at the screen. Every amount and every day a component shows goes
// through it:
//
//   const { money, whole, formatDay } = useFormat();

import { useViewer } from "@lifewright/app/screen";

import { formatFor } from "./money";

export const useFormat = () => formatFor(useViewer());
