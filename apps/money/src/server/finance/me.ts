// The person every function of the data layer works for: whose rows, their database, their day, their
// formats, their answers. The frame makes it from the session or the token (server.as).

import type { Caller } from "@lifewright/app/server";

import type { tables } from "#/db/schema";
import type { MoneyStyle } from "#/lib/money";

export type Me = Caller<typeof tables>;
/** The database, or a transaction of it. */
export type Db = Me["db"];

export const styleOf = (me: Pick<Me, "subject">): MoneyStyle => ({
	locale: me.subject.locale,
	currency: me.subject.currency,
});

/** The same person inside a transaction. */
export const inTx = (me: Me, tx: unknown): Me => ({ ...me, db: tx as Db });
