// Who a tool is answering: their FoodService (the one the screens use), how their figures are written and
// what time it is where they are. Every tool runs inside `asking` (tools.ts), so the sentences and the
// matcher read it from here instead of passing it from one function to the next. Tests swap in a fake
// with setServiceFactory and a fixed clock with setClock.

import { AsyncLocalStorage } from "node:async_hooks";

import type { Day, FoodService } from "#/food/contract";
import type { FoodFormat } from "#/food/engine/format";
import { diaryDay, suggestMeal } from "#/food/engine/meal";
import { type Me, personOf } from "#/server/food/me";

type Factory = (owner: string) => FoodService | Promise<FoodService>;
type Asking = { svc: FoodService; format: FoodFormat; timeZone: string };

const current = new AsyncLocalStorage<Asking>();
let factory: Factory | null = null;

/** Tests only: every tool call uses `f` until reset with null. */
export function setServiceFactory(f: Factory | null) {
	factory = f;
}

/** Runs a tool for this person. */
export async function asking<T>(me: Me, run: () => T | Promise<T>): Promise<T> {
	const { format, timeZone } = personOf(me);
	// read when a tool runs: a test with a fake never loads the server
	const svc = factory
		? await factory(me.owner)
		: (await import("#/server/food/service.server")).foodOf(me);
	return current.run({ svc, format, timeZone }, run);
}

/** Only for tests of a helper alone: what it says, for someone who reads figures this way. */
export const speakingTo = <T>(format: FoodFormat, run: () => T): T =>
	current.run(
		{ svc: null as unknown as FoodService, format, timeZone: "UTC" },
		run,
	);

function asker(): Asking {
	const a = current.getStore();
	if (!a) throw new Error("[mcp] this runs inside a tool (asking)");
	return a;
}

export const service = () => asker().svc;
/** How the figures of whoever is asking are written. */
export const format = () => asker().format;

const systemClock = () => new Date();
let clock: () => Date = systemClock;

/** The instant the tools reason from. */
export const now = () => clock();
/** The day it is in their diary, the same as on their screen: it changes at 04:00. */
export const today = (): Day => diaryDay(now(), asker().timeZone);
/** The meal a line goes to when they name none. */
export const defaultMeal = () => suggestMeal(now(), asker().timeZone);

/** Tests only: a fixed instant until reset with null. */
export function setClock(f: (() => Date) | null) {
	clock = f ?? systemClock;
}
