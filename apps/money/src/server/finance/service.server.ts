// The FinanceService of the contract for one person: what the screens (api.functions.ts) and the tools
// both call, so they always agree.
//
//   const today = await financeOf(await server.as(currentOwner())).today();

import type { Notify } from "@lifewright/app/server";

import { engine } from "#/finance/engine";
import { server } from "#/server/app.server";

import { createFinanceService } from "./core.server";
import { type ConnectOptions, completeBankConnection } from "./go-live.server";
import type { Me } from "./me";

// app.server.ts imports the tools, which import this file: the server is read when something is sent
const send: Notify = (...args) => server.notify(...args);

export const financeOf = (me: Me): ReturnType<typeof createFinanceService> =>
	createFinanceService(me, { engine, send });

/** Back from the bank with its code: the session, the demo purge on the first real connection, the long
 * backfill. */
export const connectBank = (me: Me, opts: ConnectOptions) =>
	completeBankConnection(me, opts, { engine, send });
