// The SQL files of an app's src/db/migrations, as { name, sql }. In the app, Vite bundles them at build
// time (import.meta.glob: nothing to ship next to the server); under `node --test` there is no Vite and
// they are read from disk. The glob itself must stay in the app (Vite only rewrites a literal pattern
// in the file that holds it), so each app keeps a three line src/db/migrations.ts:
//
//   export const bundledMigrations = () =>
//     import.meta.env
//       ? migrationsFromGlob(import.meta.glob<string>("./migrations/*.sql", { query: "?raw", import: "default", eager: true }))
//       : migrationsFromDisk(new URL("./migrations/", import.meta.url));

import fs from "node:fs";
import { fileURLToPath } from "node:url";

import type { Migration } from "./migrate";

/** The .sql files of a directory (a file: URL), read now. */
export function migrationsFromDisk(dir: URL): Migration[] {
	const path = fileURLToPath(dir);
	return fs
		.readdirSync(path)
		.filter((f) => f.endsWith(".sql"))
		.map((name) => ({ name, sql: fs.readFileSync(`${path}${name}`, "utf8") }));
}

/** What import.meta.glob(…, { query: "?raw", import: "default", eager: true }) gave: path → text. */
export function migrationsFromGlob(files: Record<string, string>): Migration[] {
	return Object.entries(files).map(([path, sql]) => ({
		name: path.slice(path.lastIndexOf("/") + 1),
		sql,
	}));
}
