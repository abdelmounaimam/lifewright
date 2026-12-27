// @lifewright/platform/db: the database of an app (client, migration runner and adoption of the old layout,
// app_meta, the owner purge). Its infrastructure tables are in @lifewright/platform/db/schema (infraTables).

export {
	BackupError,
	type BackupHeader,
	isBusy,
	readBackupHeader,
	restoreBackup,
	writeBackup,
} from "./backup.server";
export {
	connectDatabase,
	createDatabase,
	type Database,
	DatabaseInUse,
	type Db,
	dbConfig,
	declaredTables,
	openDatabase,
	type OpenOptions,
	type PlatformDatabase,
	pgliteWarning,
	type Schema,
} from "./client.server";
export { createMeta, type PlatformMeta } from "./meta.server";
export {
	type Adoption,
	adoptionLine,
	adoptPublicLayout,
	type AppSchema,
	checkSchemaName,
	MIGRATION_NAME,
	type MigrateOptions,
	type Migration,
	migrationChecksum,
	runMigrations,
	SCHEMA_NAME,
	sortMigrations,
	type SqlRunner,
	type SqlTx,
} from "./migrate";
export { migrationsFromDisk, migrationsFromGlob } from "./migrations.server";
export {
	defineView,
	type PublishedView,
	type ReadViewOptions,
	readPublishedView,
	type ViewColumnType,
	type ViewRead,
	type ViewRow,
} from "./published.server";
export { purgeUnknownOwners } from "./purge.server";
