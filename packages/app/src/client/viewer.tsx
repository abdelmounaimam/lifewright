// The person looking at the screen, for every component under the shell.

import { createContext, useContext } from "react";

import { NOBODY, type Viewer } from "../viewer";

const ViewerContext = createContext<Viewer>(NOBODY);

export const ViewerProvider = ViewerContext.Provider;

/**
 * Their locale, time zone, currency, units and label. Format every amount with it, and every day with
 * `formatDay` of /dates, which writes English words:
 *
 *   const { locale, currency } = useViewer();
 *   new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount)
 */
export const useViewer = () => useContext(ViewerContext);
