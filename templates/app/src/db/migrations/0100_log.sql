-- The app's tables. Table names stay unqualified: they land in the app's own Postgres schema.
-- Every table has an owner (who the row belongs to); a day is text, YYYY-MM-DD, never a timestamp.
-- Once a database has run this file it never changes: the next change is 0101_<what>.sql.

CREATE TABLE entries (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  day        text NOT NULL CHECK (day ~ '^\d{4}-\d{2}-\d{2}$'),
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- removed, not deleted: Undo brings it back
  removed_at timestamptz
);
CREATE INDEX entries_owner_day_idx ON entries (owner, day);

-- One row per person: what they chose in Settings. No row: the answer they gave at setup.
CREATE TABLE settings (
  owner text PRIMARY KEY,
  goal  integer NOT NULL CHECK (goal BETWEEN 1 AND 20)
);

-- Open screens follow every write to these tables, whoever makes it.
SELECT live_table('entries');
SELECT live_table('settings');

-- What other apps on the same database may read, and nothing else (src/db/published.ts).
CREATE VIEW daily_counts AS
  SELECT owner, day, count(*)::int AS entries
  FROM entries WHERE removed_at IS NULL GROUP BY owner, day;
