// How this person reads a figure (engine/format.ts), in a component.
//
//   const { fmtKcal, fmtKg } = useFormat();

import { useViewer } from "@lifewright/app/screen";

import { type FoodFormat, formatFor } from "#/food/engine/format";

export const useFormat = (): FoodFormat => formatFor(useViewer());
