// What this person has and follows (a loan, zakat, meal vouchers), for every screen: a line, a card or a
// word about something that is not theirs is never drawn.
//
//   const { loan, zakat } = useShown();

import { createContext, useContext } from "react";

import type { Shown } from "#/finance/contract";

/** Before the answer, or without a connection on a first visit: only what everyone has. */
export const NOTHING_SHOWN: Shown = {
	loan: null,
	repays: null,
	zakat: false,
	interestFree: false,
	mealVouchers: false,
};

const ShownContext = createContext<Shown>(NOTHING_SHOWN);

export const ShownProvider = ShownContext.Provider;

export const useShown = () => useContext(ShownContext);
