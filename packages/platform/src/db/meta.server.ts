// app_meta: small server state, one JSON value per key (the last build announced, ...). The table is
// the app's (infraTables of @lifewright/platform/db/schema, in its schema): each app passes its own.

import { eq } from "drizzle-orm";

import type { Db, Schema } from "./client.server";
import type { AppMetaTable } from "./schema";

export function createMeta<S extends Schema>(
	getDb: () => Promise<Db<S>>,
	appMeta: AppMetaTable,
) {
	async function getMeta<T>(key: string): Promise<T | null> {
		const db = await getDb();
		const [row] = await db
			.select({ value: appMeta.value })
			.from(appMeta)
			.where(eq(appMeta.key, key));
		return (row?.value as T | undefined) ?? null;
	}

	async function setMeta(key: string, value: unknown) {
		const db = await getDb();
		await db
			.insert(appMeta)
			.values({ key, value, updatedAt: new Date() })
			.onConflictDoUpdate({
				target: appMeta.key,
				set: { value, updatedAt: new Date() },
			});
	}

	return { getMeta, setMeta };
}

export type PlatformMeta = ReturnType<typeof createMeta>;
