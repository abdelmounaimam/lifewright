// The tables every app has, as migrations. The frame owns the numbers 0001 to 0099, an app starts at
// 0100: both can add files later without ever taking the same number. A file that shipped is never
// edited (each database keeps its checksum): the next change is the next number.

import type { Migration } from "@lifewright/platform/db";

/** The first number an app's own migration may take. */
export const FIRST_APP_MIGRATION = 100;

export const FRAME_MIGRATIONS: readonly Migration[] = [
	{
		name: "0001_frame.sql",
		sql: `-- OAuth clients of the MCP server (they register themselves). The secret is kept as a sha256, never as it is.
CREATE TABLE oauth_clients (
  client_id     text PRIMARY KEY,
  client_name   text,
  redirect_uris jsonb NOT NULL,
  auth          text NOT NULL CHECK (auth IN ('none', 'client_secret_post', 'client_secret_basic')),
  secret_hash   text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_clients_created_at_idx ON oauth_clients (created_at DESC);

-- Access and refresh tokens, as sha256. label is the access label the token stands for: a label
-- removed from the access codes loses every token at once (checked on use). A refresh token is marked
-- rotated when exchanged: presented again later, it is a stolen copy and revokes its client.
CREATE TABLE oauth_tokens (
  token_hash text PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('access', 'refresh')),
  label      text NOT NULL,
  client_id  text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  resource   text NOT NULL,
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz
);
CREATE INDEX oauth_tokens_expires_at_idx ON oauth_tokens (expires_at);
CREATE INDEX oauth_tokens_label_idx ON oauth_tokens (label);
CREATE INDEX oauth_tokens_client_id_idx ON oauth_tokens (client_id);

-- Authorization codes, as sha256: ten minutes, single use. In the database, not in memory: a code given
-- by an instance about to stop still works on the one that replaces it.
CREATE TABLE oauth_codes (
  code_hash    text PRIMARY KEY,
  client_id    text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  challenge    text NOT NULL,
  label        text NOT NULL,
  resource     text NOT NULL,
  expires_at   timestamptz NOT NULL
);
CREATE INDEX oauth_codes_expires_at_idx ON oauth_codes (expires_at);

-- Web push, one row per device of an owner.
CREATE TABLE push_subscriptions (
  owner      text NOT NULL,
  endpoint   text NOT NULL,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  prefs      jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, endpoint)
);

-- Small server state, a key and a JSON value.
CREATE TABLE app_meta (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Live screens: SELECT live_table('entries') in a migration makes every committed write to that table
-- tell the open screens of its owner to read again, whoever wrote it. The announcement names the table
-- and the owner, never the data. Postgres sends the same one once per transaction, however many rows.
CREATE FUNCTION notify_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  who text := CASE WHEN TG_OP = 'DELETE' THEN OLD.owner ELSE NEW.owner END;
BEGIN
  IF who IS NOT NULL THEN
    PERFORM pg_notify('life_changes', json_build_object(
      'schema', TG_TABLE_SCHEMA, 'table', TG_TABLE_NAME, 'owner', who)::text);
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION live_table(name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TRIGGER live_change AFTER INSERT OR UPDATE OR DELETE ON %I
    FOR EACH ROW EXECUTE FUNCTION notify_change()', name);
END $$;
`,
	},
	{
		name: "0002_computer.sql",
		sql: `-- What the person's own computer did for the app (src/server/computer.ts): one row per look at the
-- outside, a failed one included. sources and counts are what the screens show.
CREATE TABLE computer_runs (
  id        text PRIMARY KEY,
  owner     text NOT NULL,
  looked_at timestamptz NOT NULL,
  ended_at  timestamptz NOT NULL,
  ok        boolean NOT NULL,
  problem   text,
  sources   jsonb NOT NULL,
  counts    jsonb NOT NULL
);
CREATE INDEX computer_runs_owner_idx ON computer_runs (owner, ended_at);

-- What the person asked for in the app, for the assistant to do. about: the id of the thing.
CREATE TABLE computer_requests (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  kind       text NOT NULL,
  about      text,
  note       text,
  status     text NOT NULL CHECK (status IN ('open', 'taken', 'done', 'withdrawn')),
  asked_at   timestamptz NOT NULL DEFAULT now(),
  changed_at timestamptz NOT NULL DEFAULT now(),
  result     text
);
CREATE INDEX computer_requests_owner_idx ON computer_requests (owner, status);

SELECT live_table('computer_runs');
SELECT live_table('computer_requests');
`,
	},
	{
		name: "0003_knowledge.sql",
		sql: `-- What was distilled on the person's computer and given to the app (src/server/knowledge.ts), a subject a
-- row. No owner: everyone who uses the app can question it. No live_table: nothing on a screen waits for it.
CREATE TABLE knowledge_packs (
  subject  text PRIMARY KEY,
  about    jsonb NOT NULL,
  hash     text NOT NULL,
  pack     text NOT NULL,
  given_at timestamptz NOT NULL
);
`,
	},
];

/** The frame's migrations, then the app's; an app file that takes one of the frame's numbers is refused. */
export function allMigrations(own: readonly Migration[]): Migration[] {
	for (const m of own)
		if (Number(m.name.slice(0, 4)) < FIRST_APP_MIGRATION)
			throw new Error(
				`[db] migration ${m.name}: an app's files start at 0100, the numbers below belong to @lifewright/app`,
			);
	return [...FRAME_MIGRATIONS, ...own];
}
