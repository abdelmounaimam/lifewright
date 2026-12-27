// From nothing, or from the demo, to the real bank: the session, the demo's rows out of the way
// (demo.server.ts), then the long backfill and the steps that follow a sync. What the person wrote before
// stays: a line of theirs that the bank brings too is shown to them (engine/twice.ts), and they choose.

import type { BankProvider } from "#/bank/provider";
import type { PsuContext } from "#/bank/types";

import { providerFor } from "./bank.server";
import { afterSync, invalidateSnapshot } from "./core.server";
import { purgeDemoData } from "./demo.server";
import type { Me } from "./me";
import type { NotifyDeps } from "./notify.server";
import { runSync, type SyncResult } from "./sync.server";

export type ConnectOptions = {
	code: string;
	psu?: PsuContext;
	now?: () => Date;
	/** tests: a ready provider */
	provider?: BankProvider;
};

/**
 * The bank callback's work once the state is checked: the session from the code, the demo purge when
 * this is a real bank and demo rows remain, then the long backfill and the after sync steps.
 */
export async function completeBankConnection(
	me: Me,
	opts: ConnectOptions,
	deps: NotifyDeps,
): Promise<SyncResult> {
	const { owner } = me;
	const now = opts.now ?? (() => new Date());
	const provider = opts.provider ?? (await providerFor(me, { now }));
	await provider.completeAuth({ code: opts.code, psu: opts.psu });
	if (provider.id !== "mock") {
		const purged = await purgeDemoData(me, now());
		invalidateSnapshot(owner);
		if (purged)
			console.log(
				`[bank] ${owner}: demo data purged ${JSON.stringify(purged)}`,
			);
	}
	const r = await runSync(me, {
		mode: "backfill",
		psu: opts.psu,
		now: now(),
		provider,
	});
	invalidateSnapshot(owner);
	if (r.ok) await afterSync(me, { ...deps, now });
	return r;
}
