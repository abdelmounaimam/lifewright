// The files of src/db/migrations. Nothing to register: a new file is found by its name. The pattern has
// to be written in the app, Vite only reads it here.

import { migrationsFromDisk, migrationsFromGlob } from "@lifewright/app/server";

export const migrations = () =>
	// tests run without Vite: the files are read from the disk
	import.meta.env
		? migrationsFromGlob(
				import.meta.glob<string>("./migrations/*.sql", {
					query: "?raw",
					import: "default",
					eager: true,
				}),
			)
		: migrationsFromDisk(new URL("./migrations/", import.meta.url));
