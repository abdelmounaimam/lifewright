// The plan the assistant is preparing. In the conversation of the app a proposed plan waits on its card; for
// the assistant through the connector it waits here, one a person, until they agree to it.

import { loggable } from "@lifewright/platform/http";
import { eq } from "drizzle-orm";

import { planDrafts } from "#/db/schema";
import type { StoredPlan } from "#/gym/program";
import { isPlanShape } from "#/gym/types";

import type { Me } from "./person.server";

export type Draft = {
	plan: Omit<StoredPlan, "createdAt" | "updatedAt">;
	at: number;
};
const isDraftPlan = (p: unknown): p is Draft["plan"] => isPlanShape(p);

type Of = Pick<Me, "owner" | "db">;

// one write at a time per person, in order; a read waits for the writes before it
const writes = new Map<string, Promise<unknown>>();

export async function readDraft({ owner, db }: Of): Promise<Draft | null> {
	await writes.get(owner);
	const [row] = await db
		.select()
		.from(planDrafts)
		.where(eq(planDrafts.owner, owner));
	const plan = row?.plan;
	return row && isDraftPlan(plan) ? { plan, at: row.atMs } : null;
}

/** Keeps the draft, or drops it (null). */
export function writeDraft({ owner, db }: Of, plan: Draft["plan"] | null) {
	const save = async () => {
		if (!plan) await db.delete(planDrafts).where(eq(planDrafts.owner, owner));
		else {
			const row = { owner, plan, atMs: Date.now() };
			await db
				.insert(planDrafts)
				.values(row)
				.onConflictDoUpdate({ target: planDrafts.owner, set: row });
		}
	};
	const next = (writes.get(owner) ?? Promise.resolve()).then(save);
	writes.set(
		owner,
		next.catch((err: unknown) =>
			console.error("[tools] draft not saved", loggable(err)),
		),
	);
	return next;
}
