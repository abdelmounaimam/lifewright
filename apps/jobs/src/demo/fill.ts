// Fills the app on this computer with an invented search, to look at its screens: in its folder, with the
// app stopped, `node --import @lifewright/app/ts-hooks src/demo/fill.ts dev`. "dev" is the person: the
// access code of a copy that nobody set up. It refuses to touch a search that exists.

import { server } from "#/server/app.server";

import { fillSearch } from "./search";

const owner = process.argv[2] ?? "dev";
const me = await server.as(owner);
await fillSearch(me, (run) =>
	me.db.insert(server.tables.computerRuns).values({
		id: run.id,
		owner,
		lookedAt: new Date(run.lookedAt),
		endedAt: new Date(run.endedAt),
		ok: run.ok,
		problem: run.problem,
		sources: run.sources,
		counts: run.counts,
	}),
);
await server.closeDb();
console.log(`An invented search is there for "${owner}".`);
