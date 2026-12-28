# @lifewright/platform, the guide for an agent

The server infrastructure every app shares: typed environment, access codes and session cookie, Google sign-in, HTTP hardening, database, OAuth, MCP server, push notifications, live screens, Nitro plugins. An app wires it once and adds only its own logic. Read this before changing the package or wiring an app by hand.

The package is consumed as source: no build. The head comment of each file explains its design; this guide says where to look and which rules hold.

## Map
| Path | What it gives | Import |
|---|---|---|
| `src/env.server.ts` | `defineEnv` (zod): the platform's variables plus the app's, parsed at each read, all checked at boot | `@lifewright/platform/env` |
| `src/config.server.ts` | `createConfig`: public address (`baseUrl`), signing key (`sessionSecret`), production or `vite dev` | `/config` |
| `src/access.server.ts` | `createAccess`: `ACCESS_CODES`, the signed `<app>_access` cookie, the `/api/access` handlers, the limit on wrong codes; or an account directory | `/access` |
| `src/sessions.server.ts` | `createSessions`: the end of every access of one person (sign out everywhere, a new code), kept in app_meta | `/sessions` |
| `src/http/` | security headers and CSP, body limits, compression, rate limiters, same origin check, the gate and errors of server functions | `/http` |
| `src/same-site-path.ts` | `sameSitePath`: a redirect stays on this site | `/same-site-path` |
| `src/db/` | `createDatabase` (Postgres or PGlite), the migration runner (`migrate.ts`), `createMeta` (app_meta), published views (`defineView`, `readPublishedView`), backup and restore (`backup.server.ts`), the purge of unknown owners | `/db` |
| `src/db/schema.ts` | `infraTables(schema)`: the infrastructure tables (OAuth, push subscriptions, app_meta) in the app's schema | `/db/schema` |
| `src/live.server.ts` | `createLive`: the stream that says "something of yours changed" (`/api/live`) | `/live` |
| `src/oauth.server.ts` | `createOAuth`: OAuth 2.1 for the MCP server (client registration, consent page, PKCE, tokens) | `/oauth` |
| `src/google/` | `createGoogleSignIn` and its variables (`settings.ts`); what the browser shares: start address, error sentences (`errors.ts`) | `/google`, `/google/errors` |
| `src/mcp/` | `createMcpServer` (transport of `/api/mcp`), `createToolKit` (`defineTool`, `text`, `data`, `fail`) | `/mcp` |
| `src/push/` | what the browser and the server share (`push.ts`), `createPush` (`push.server.ts`) | `/push`, `/push/server` |
| `src/nitro.server.ts` | Nitro plugins: `securityPlugin`, `cachePlugin`, `serverFnMiddleware`, `bootPlugin` | `/nitro` |
| `src/build/published-styles.ts` | `publishedStyles`, a Nitro module: the build fails when the server links to a stylesheet that is not published | `/build` |
| `src/testing.ts` | for tests only: an MCP client in memory, the fake Google provider, the database checks of `db/testing.ts` | `/testing` |
| `src/test-kit.ts` | a platform wired for an app named "test": the package's own tests only | none |
| `scripts/ts-hooks.mjs` | lets Node resolve imports without an extension: tests, scripts | `/ts-hooks` |
| `scripts/google-e2e.mjs` | Google sign-in end to end on an app's production build | run it |

A file that touches a secret, the disk or the database is named `*.server.ts`. The files the browser may load (`same-site-path.ts`, `push/push.ts`, `http/`, `google/errors.ts`) touch none of them.

## How an app is wired
These files are the contract, whether the app writes them or a package above this one does it for the app.

- **`src/env.server.ts`** is the only module of an app that reads `process.env`: `export const appEnv = defineEnv({ ...the app's variables })`, `export const env = appEnv.get`. The rest asks for `env("NAME")`, typed. A module whose API takes a raw record gets `appEnv.raw()`, and its variables are still declared, so the boot check covers them.
- **`src/server/platform.server.ts`** holds what does not need the database: `config`, `access`, body limits, errors, gate, security headers.
- **What needs the database lives in small files of its own** (`src/db/client.server.ts`, `src/server/oauth.server.ts`, `push.server.ts`, the MCP server). Reason: `platform.server.ts` is imported by `src/start.ts`, which also goes into the browser bundle; the database client and the SQL files must not follow.
- The app keeps its `import.meta.glob` of migrations: a glob only sees the package it is written in.
- One file per Nitro plugin, which only calls the factory (`export default cachePlugin();`).

## Rules
- **Nothing that belongs to one app**: no app name, cookie name, domain route, table or product text. What differs comes in as a parameter. The package never imports from an app.
- **One place decides who is a valid label**: `createAccess`. With static lists, the labels are those of `ACCESS_CODES` and, with Google on, of `GOOGLE_ACCOUNTS`. A label removed from both loses its cookie and its MCP tokens on the next request. Checking a code (`labelForCode`) and issuing a session (`issueCookie`) stay two functions, so another way to sign in never becomes a second identity.
- **The owner comes from the session or the token, never from the client.**
- **A new platform variable** is declared in `platformEnvShape` with its type and default; a rule across variables goes in `platformRules`. An error names the variable, never its value. The lint refuses `process.env` anywhere else. `APP_TZ` has no default here: the app decides.
- **No `any`**: `Db<S>` is typed by the app's schema.
- **What a code opened ends with it.** Cookies and tokens carry the mark of the code they were made under (`access.mark`). `ACCESS_RENEWED` (`label:<when>`, written by `pnpm lw code --new`) changes the mark for someone who only signs in with Google. `sessions.ready()` is awaited before the first request that says who it is.
- **A built server has no code and no key of its own.** `dev:dev` and the known signing key exist under `vite dev` and in tests only (`isBuilt`); without `SESSION_SECRET` and `ACCESS_CODES` it does not start. It listens on 127.0.0.1 unless `HOST` says otherwise, as the Dockerfile does.
- **A limit protects every door**: 20 wrong codes per network in 10 minutes (an IPv4 address, or a /64 of IPv6: `networkOf`), and no ceiling common to everybody, which would let a stranger close the door for the person. Only a code shorter than 16 characters has one, 200 an hour, and a device that signed in once is not behind it. 30 Google attempts, 240 MCP calls per label in 10 minutes. Bodies are capped (server functions 64 KB, MCP 256 KB, forms 16 KB, the rest 1 MB unless `createBodyLimits` says otherwise). A new door gets its own `createLimiter`.
- A change here changes every app at once: run the tests of each one.

## Database
- **Each app owns one Postgres schema**, named after its folder and passed to `createDatabase` as `pgSchema`. All its tables live there, its copy of the infrastructure tables and its `_migrations` included. So several apps can share one `DATABASE_URL`, and each can also run alone on its own. Without `DATABASE_URL`, PGlite runs in `DATA_DIR/pglite`; under `node --test` it is always in memory.
- **Declare tables with `<app>Schema.table(...)`, never `pgTable`**: that would be `public`, and opening the database refuses it.
- **Migration files name their tables without a schema.** The runner applies each in a transaction with `SET LOCAL search_path` on the app's schema alone, so an `ALTER TABLE` cannot reach another app. The advisory lock is the same for every app of a database: two that boot together go one after the other.
- **A migration never changes once shipped.** Its name and checksum (first 16 hex characters of its sha256) are recorded. An edited file only gets a warning in the log and is never run again: databases that had the old version keep it, new ones get the other, and nothing says so on screen. Fix a mistake with a new file. The formatter leaves `.sql` alone for this reason.
- Raw SQL must be right by itself: tables through the drizzle object (`${entries}`) or with their schema. The connection's `search_path` is only a safety net.
- **The `owner` and `day` rule**: every table has `owner text NOT NULL` (the access label), except those the app lists in `TABLES_WITHOUT_OWNER`, each with its reason. A column named `day` is text, `YYYY-MM-DD`: a timestamp would move to another day with the time zone. An app keyed by account declares its owner column per table, the third argument of `ownerDayViolations`.

### Add a table
1. A new file in the app's `src/db/migrations/`: the next number, then a name (`0104_water.sql`). Table names without a schema.
2. The same columns, types, nullability and primary key in the app's `src/db/schema.ts`, added to its `schema` object.
3. `owner text NOT NULL`, or an entry in `TABLES_WITHOUT_OWNER` with its reason.
4. Decide whether its writes are announced to open screens (Live screens, below).
5. Run the app's `src/db/db.test.ts`. `schemaDrift` compares the migrated database with the drizzle declaration, `ownerDayViolations` checks the rule. These two make the types of the database worth trusting.

### Published views: sharing data between apps
An app never imports another app and never names its tables. When one app's data serves another, it goes through a published view.

- **The publisher** creates a view in its own schema by a migration, with an `owner` column, reading only its own tables. It declares it with `defineView`, and its database test calls `publishedViewProblems`: each declared view exists with exactly these columns and types, and every view of the schema is declared.
- **The reader** declares the columns it needs with its own `defineView` (its copy of the contract) and calls `readPublishedView(database, view, { owner })`, in a read only transaction. When the view is not in this database the answer is `{ available: false }`: the reader keeps its own behaviour. A view that lost a column throws: log it and go on.
- **A published view never changes in place**: another shape is a new view next to it. Removing one breaks its readers.

### Adoption
An older layout kept an app's tables in `public`. When `public._migrations` exists and `<schema>._migrations` does not, the runner moves this app's tables into its schema with `ALTER TABLE ... SET SCHEMA`: nothing is copied or dropped, and one log line says what moved. It refuses, changing nothing, when it cannot be sure the tables are this app's:
- `public._migrations` is empty, or records a file that is not the app's or that has changed;
- `public` holds tables with the app's names but no `_migrations`;
- the schema already holds tables but no `_migrations`.

After a refusal, back up the database, find out whose tables they are, then move them by hand or remove them. Never edit `_migrations` to get past it. A database created with the schema layout never meets any of this.

### Backup and restore
`writeBackup` gives the content of the app's schema as text, `restoreBackup` puts one back in its place: the same file for Postgres and PGlite, whole or not at all. The head of `src/db/backup.server.ts` describes the format.
- The schema is made again from the app's migrations, never from the file: a migration that shipped is never edited nor removed, or the older backups cannot come back.
- A backup of an older version is brought up to date by the later migrations, which then run on real rows.
- `inPlace` names a table that is neither in the text nor copied: the bytes of the files, which arrived before. It leaves the schema while that is made again, then comes back. `check` refuses the whole restore when something is missing.
- A restore takes every table before it touches one, and lets go to start again when someone is writing: they finish first.
- The role of the database must be allowed to set `session_replication_role` (it is on Railway and in PGlite).

## Google sign-in
A second way to get the same session for the same label, never a second identity.

- **On when `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_ACCOUNTS` are all set.** `GOOGLE_ACCOUNTS="me:me@example.com,sam:sam@example.com"` is the guest list; a label may have several emails. Some but not all, or an email under two labels, stops the server at boot. None: no button, and the routes answer 404. The address to register at Google is `<public address>/api/auth/google/callback`.
- **The flow** (`openid-client`): code with PKCE, `state` and `nonce` in a signed cookie of 10 minutes, the ID token checked by the library, `email_verified` required, then the label's ordinary cookie. The only hand written part is the cookie that links the two routes.
- **A failure** returns to the sign-in page (`signInPath`, `/signin` by default) with `?google_error=<code>`. "Not invited" never says who is. The log names the reason, never a code or a token.
- The button is a plain link, so the CSP needs nothing new. The connector's consent page offers Google too and comes back to the same request.

### Account directory
For an app whose accounts live in its database instead of static lists: `createAccess({ app, config, directory })` and `defineEnv(extra, { accountDirectory: true })`.
- `isLabel(label)` and `fromGoogle(identity)` ask the database, so sessions are read with `readSession`. The functions of the static lists (`isAccessLabel`, `readAccess`, `labelList`...) throw rather than answer wrongly. `ACCESS_CODES` is not read, and `GOOGLE_ACCOUNTS` must stay unset.
- `fromGoogle` matches by Google subject first, then by verified email, never by an unverified one.
- `createOAuth` takes `canAuthorize` (refuse an account on the consent page), `signInLinks` and `resourcePath`. `createMcpServer` takes `build` instead of `tools`, for a server written another way; `tools` may also be a function, asked at each request, when what an app offers depends on what it holds. With `errors` (the error policy of the app), a refusal written for the person reaches the model in its words; any other failure stays "failed on the server".

## Live screens
Whoever writes (the app, the assistant through MCP, a job, `psql`), the open screens read their data again: a `live_change` trigger, `NOTIFY life_changes`, one `LISTEN` per server, `GET /api/live`, then `useLiveRefresh` of `@lifewright/ui`.

- **The signal carries no data**, only "this table of this owner changed": the screen reads again through its usual reads, so rights are decided in one place.
- **The signal comes from the database, not from the code.** Do not add an `emit()` next to it.
- **A new table** gets its trigger in its migration, or joins the list of quiet tables in the app's test (`quietTables`), which fails until one is chosen:
  `CREATE TRIGGER live_change AFTER INSERT OR UPDATE OR DELETE ON <table> FOR EACH ROW EXECUTE FUNCTION notify_change();`
  The function `notify_change` comes from the app's first migrations.
- **Never a trigger on a table that a read writes to** (a cache, a last seen date): each read would announce itself and be read again, forever.
- `NOTIFY` keeps no history, so the server says "read everything" when a stream opens and after a lost connection. A stream ends after 10 minutes and opens again, which checks the session again.
- `onChange` drops what the server keeps in memory before the screen is told. `alsoTables` follows another app's table on a shared database; `NOTIFY` never leaves a database.
- A form copies its values when it opens or when the saved value changes, never at each new object read: a refresh would erase what is being typed.

## Test
- This package: `pnpm --filter @lifewright/platform test` and `typecheck`. The whole workspace: `pnpm verify`.
- On a real Postgres too: `TEST_POSTGRES_URL=postgres://postgres@127.0.0.1:5432/postgres pnpm test`, with a role that may create databases (each test makes its own and drops it). Run it after any change to `src/db/`: two instances booting together only exist there.
- Google sign-in end to end, on a production build and never against Google: `scripts/google-e2e.mjs` (its head says how). Real Google is checked by hand after a deployment.
- An app keeps the tests of its wiring: cookie name, body limits, routes that refuse without a session, two owners who never see each other's rows, drift, the `owner` and `day` rule.
- A visible change (headers, consent page) is proven by captures: `tools/screens/README.md`.
