import type { TodayView } from "#/finance/contract";

/** An answer kept on the device by an older version has no pay: it was once a month then. */
export const payOf = (view: TodayView): TodayView["pay"] =>
	view.pay ?? { opensMonth: true, next: view.nextPayday };
