// What the food screens can do (useFood: the FoodService of the contract, src/lib/food-live.ts), and the
// reads made inside a sheet (useRead). The writes go through the frame's useWrite: busy while it runs, a
// toast with Undo, the screens read again.

import type { FoodService } from "#/food/contract";
import { liveFood } from "#/lib/food-live";

export {
	errorText,
	ReadError,
	readErrorText,
	useOffline,
	useRead,
	useWrite,
} from "@lifewright/app/screen";

export const useFood = (): FoodService => liveFood;
