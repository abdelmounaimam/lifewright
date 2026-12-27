// A backup comes back whole, on PGlite, on Postgres when TEST_POSTGRES_URL names one, and from one to
// the other. A backup that cannot be restored changes nothing.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { pgSchema, text } from "drizzle-orm/pg-core";

import { readBackupHeader, restoreBackup, writeBackup } from "./backup.server";
import { type Database, openDatabase, type Schema } from "./client.server";
import type { Migration } from "./migrate";
import { freshPostgresDatabase } from "./testing";

const garden = pgSchema("garden");
const schema = {
	beds: garden.table("beds", { owner: text("owner").notNull() }),
};

const FIRST: Migration[] = [
	{
		name: "0001_beds.sql",
		sql: `CREATE TYPE light AS ENUM ('sun', 'shade');
CREATE TABLE beds (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  owner text NOT NULL,
  light light NOT NULL,
  width double precision,
  tags text[] NOT NULL DEFAULT '{}',
  note jsonb,
  photo bytea,
  day date,
  at timestamptz,
  every interval,
  doubled double precision GENERATED ALWAYS AS (width * 2) STORED
);
CREATE TABLE plants (
  owner text NOT NULL,
  name text NOT NULL,
  bed int NOT NULL REFERENCES beds (id),
  price numeric(8, 2),
  PRIMARY KEY (owner, name)
);
CREATE TABLE sessions (id text PRIMARY KEY);
CREATE TABLE written (n int NOT NULL);
CREATE FUNCTION count_plant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO written VALUES (1); RETURN NULL; END $$;
CREATE TRIGGER count_plant AFTER INSERT ON plants FOR EACH ROW EXECUTE FUNCTION count_plant();
INSERT INTO beds (owner, light) VALUES ('example', 'sun');`,
	},
];
const LATER: Migration[] = [
	...FIRST,
	{
		name: "0002_shouted.sql",
		sql: `ALTER TABLE plants ADD COLUMN loud text;
UPDATE plants SET loud = upper(name);
ALTER TABLE plants ALTER COLUMN loud SET NOT NULL;`,
	},
];

const HARD = "a \"quote\", a \\ and\na line, 'é', 🌱, \t{}[]$1";

const POSTGRES = process.env.TEST_POSTGRES_URL;
const ends: (() => Promise<unknown>)[] = [];
after(async () => {
	for (const end of [...ends].reverse()) await end();
});

async function open(where: string, migrations = FIRST) {
	const pg =
		where === "postgres" ? await freshPostgresDatabase(POSTGRES ?? "") : null;
	if (pg) ends.push(pg.drop);
	const d = await openDatabase(schema, {
		...(pg ? { url: pg.url } : { dataDir: ":memory:" }),
		migrations,
		pgSchema: "garden",
	});
	ends.push(() => d.close());
	return d;
}
type Db = Database<Schema>;
const ask = (d: Pick<Db, "runner">, sql: string, params: unknown[] = []) =>
	d.runner.transaction((tx) => tx.query(sql, params));

async function fill(d: Pick<Db, "runner">) {
	await ask(d, "DELETE FROM garden.beds");
	await ask(
		d,
		`INSERT INTO garden.beds (owner, light, width, tags, note, photo, day, at, every)
		 VALUES ('sam', 'shade', 0.1, ARRAY[$1::text, 'NULL', ''], $2::text::jsonb, '\\x00ff10', '2026-02-28',
		         '2026-03-01 12:34:56.789012+05', '1 month 2 days 03:04:05'),
		        ('kim', 'sun', 'NaN', '{}', 'null', NULL, NULL, NULL, NULL)`,
		[HARD, JSON.stringify({ said: HARD, big: 12345678901234 })],
	);
	await ask(
		d,
		`INSERT INTO garden.plants SELECT 'sam', 'plant ' || g, 2, g / 100.0 FROM generate_series(1, 2500) g`,
	);
	await ask(d, `INSERT INTO garden.plants VALUES ('kim', $1, 3, NULL)`, [HARD]);
	await ask(d, "INSERT INTO garden.sessions VALUES ('of then')");
}
const backup = (d: Db) =>
	writeBackup(d, {
		app: "garden",
		without: ["sessions"],
		now: new Date("2026-04-09T10:00:00Z"),
	});
const restore = (d: Db, from: string, migrations = FIRST) =>
	restoreBackup(d, from, { app: "garden", migrations, keep: ["sessions"] });

const PLACES = POSTGRES ? ["pglite", "postgres"] : ["pglite"];
for (const from of PLACES)
	for (const to of PLACES)
		test(`${from} to ${to}: every value comes back, and the app goes on`, async () => {
			const a = (await open(from)) as unknown as Db;
			await fill(a);
			const said = await backup(a);
			assert.equal(said, await backup(a), "the same content, the same text");
			assert.ok(!said.includes("of then"), "what is left out stays out");
			const header = readBackupHeader(said);
			assert.equal(header.app, "garden");
			assert.ok(!header.tables.beds.includes("doubled"), "computed again");

			const b = (await open(to)) as unknown as Db;
			await ask(b, "INSERT INTO garden.sessions VALUES ('of now')");
			await ask(
				b,
				"INSERT INTO garden.beds (owner, light) VALUES ('x', 'sun')",
			);
			assert.deepEqual(await restore(b, said), {
				beds: 2,
				plants: 2501,
				written: 2501,
			});
			assert.equal(await backup(b), said, "nothing lost, nothing added");
			assert.deepEqual(await ask(b, "SELECT id FROM garden.sessions"), [
				{ id: "of now" },
			]);
			const [bed] = await ask(
				b,
				"SELECT doubled, tags[1] AS tag, note->>'said' AS said FROM garden.beds WHERE owner = 'sam'",
			);
			assert.deepEqual(bed, { doubled: 0.2, tag: HARD, said: HARD });

			// the app writes again: its numbers go on, its triggers and its rules are back
			const [next] = await ask(
				b,
				"INSERT INTO garden.beds (owner, light) VALUES ('sam', 'sun') RETURNING id",
			);
			assert.equal(next.id, 4);
			await ask(b, "INSERT INTO garden.plants VALUES ('lee', 'mint', 4, 1)");
			const [n] = await ask(b, "SELECT count(*)::int AS n FROM garden.written");
			assert.equal(n.n, 2502);
			await assert.rejects(
				ask(b, "INSERT INTO garden.plants VALUES ('lee', 'sage', 99, 1)"),
				/foreign key/,
			);
		});

for (const where of PLACES) {
	test(`${where}: an old backup fits the app of today`, async () => {
		const old = (await open(where)) as unknown as Db;
		await fill(old);
		const said = await backup(old);
		const today = (await open(where, LATER)) as unknown as Db;
		await restore(today, said, LATER);
		const rows = await ask(
			today,
			"SELECT loud FROM garden.plants WHERE name = 'plant 7'",
		);
		assert.deepEqual(rows, [{ loud: "PLANT 7" }]);
		await assert.rejects(
			async () => restore(old, await backup(today)),
			/later version of the app \(0002_shouted\.sql\)/,
		);
	});

	test(`${where}: a backup that is wrong changes nothing`, async () => {
		const d = (await open(where)) as unknown as Db;
		await fill(d);
		const said = await backup(d);
		const lines = said.split("\n");
		const without = (n: number) => lines.filter((_, i) => i !== n).join("\n");
		const wrong: [string, RegExp][] = [
			["", /not a backup/],
			["{}\n", /not a backup/],
			["<html>\n</html>", /not a backup/],
			[lines.slice(0, 20).join("\n"), /its end is missing/],
			[without(5), /plants has 2500 rows out of 2501/],
			[said.replace('"t":"plants"', '"t":"planets"'), /Line 4 /],
			[said.replace('"app":"garden"', '"app":"food"'), /backup of "food"/],
			[said.replace(/"checksum":"\w+"/, '"checksum":"0"'), /another 0001/],
			// refused by the database, once the rows of now are already gone
			[said.replace('"shade"', '"moon"'), /light/],
			[
				said.replace('"beds":["id"', '"beds":["id\\"; DROP TABLE x"'),
				/does not match/,
			],
		];
		for (const [text, why] of wrong)
			await assert.rejects(restore(d, text), why);
		assert.equal(await backup(d), said);
	});
}

test(
	"someone who writes in two tables while a restore passes finishes first",
	{ skip: !POSTGRES && "needs TEST_POSTGRES_URL" },
	async () => {
		const d = await open("postgres");
		const text = await writeBackup(d, { app: "garden" });
		const restore = () =>
			restoreBackup(d, text, { app: "garden", migrations: FIRST });
		// whatever the order of the restore is, one of the two is the wrong one
		for (const [one, other] of [
			["plants", "sessions"],
			["sessions", "plants"],
		]) {
			let restored: Promise<unknown> | undefined;
			await d.runner.transaction(async (tx) => {
				await tx.exec(`LOCK TABLE ${one} IN ROW EXCLUSIVE MODE`);
				restored = restore();
				await new Promise((done) => setTimeout(done, 100));
				await tx.exec(`LOCK TABLE ${other} IN ROW EXCLUSIVE MODE`);
				// longer than Postgres waits before it looks for a deadlock
				await new Promise((done) => setTimeout(done, 1200));
			});
			await restored;
		}
	},
);
