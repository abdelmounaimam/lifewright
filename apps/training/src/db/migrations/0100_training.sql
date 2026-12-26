-- What the app holds. Every row belongs to an owner (the access label); a day is text, YYYY-MM-DD.
-- Table names stay unqualified: they land in the app's own Postgres schema.
--
-- The logbook is one row per record. The app's documents are rebuilt from these rows exactly as they
-- were written (src/server/logbook-codec.server.ts): a key with no column of its own goes to `extra`, and
-- `absent` lists the keys whose null column means "the key was not there" rather than "the key was null".
-- Times are milliseconds since 1970 (double precision), as the app writes them. Weights are kilos and
-- lengths centimetres, whatever the person counts in.

-- A workout. `id` is the record's key in the logbook (the record's own id, when it differs, is in extra).
CREATE TABLE workouts (
  owner         text NOT NULL,
  id            text NOT NULL,
  day           text NOT NULL,
  day_id        text NOT NULL,
  started_at_ms double precision NOT NULL,
  ended_at_ms   double precision,
  deload        boolean,
  plan_id       text,
  note          text,
  updated_at_ms double precision NOT NULL,
  deleted       boolean,
  absent        jsonb,
  extra         jsonb,
  PRIMARY KEY (owner, id)
);
CREATE INDEX workouts_owner_day_idx ON workouts (owner, day);

-- An exercise of a workout, in order (position from 0).
CREATE TABLE workout_entries (
  owner      text NOT NULL,
  workout_id text NOT NULL,
  position   integer NOT NULL,
  entry_id   text,
  key        text NOT NULL,
  name       text NOT NULL,
  swapped    boolean,
  assisted   boolean,
  note       text,
  absent     jsonb,
  extra      jsonb,
  PRIMARY KEY (owner, workout_id, position),
  FOREIGN KEY (owner, workout_id) REFERENCES workouts (owner, id) ON DELETE CASCADE
);

-- A set of an exercise, in order. weight_kg: added load for a bodyweight lift (0 = bodyweight,
-- negative = assistance); reps: or seconds for a hold; rir: reps in reserve.
CREATE TABLE workout_sets (
  owner          text NOT NULL,
  workout_id     text NOT NULL,
  entry_position integer NOT NULL,
  position       integer NOT NULL,
  set_id         text NOT NULL,
  weight_kg      double precision,
  reps           double precision,
  rir            double precision,
  done           boolean,
  warm_up        boolean,
  absent         jsonb,
  extra          jsonb,
  PRIMARY KEY (owner, workout_id, entry_position, position),
  FOREIGN KEY (owner, workout_id, entry_position)
    REFERENCES workout_entries (owner, workout_id, position) ON DELETE CASCADE
);

-- A body log (weight, waist). `id` is the record's key in the logbook.
CREATE TABLE body_logs (
  owner         text NOT NULL,
  id            text NOT NULL,
  day           text NOT NULL,
  weight_kg     double precision,
  waist_cm      double precision,
  updated_at_ms double precision NOT NULL,
  deleted       boolean,
  absent        jsonb,
  extra         jsonb,
  PRIMARY KEY (owner, id)
);
CREATE INDEX body_logs_owner_day_idx ON body_logs (owner, day);

-- A plan of the person: a document, kept whole.
CREATE TABLE plans (
  owner         text NOT NULL,
  id            text NOT NULL,
  updated_at_ms double precision NOT NULL,
  doc           jsonb NOT NULL,
  PRIMARY KEY (owner, id)
);

-- The settings of a logbook, one row per person; plan_log (every plan choice, oldest first) is a document.
CREATE TABLE settings (
  owner              text PRIMARY KEY,
  updated_at_ms      double precision,
  deload_until       text,
  rest_sound         boolean,
  plan_id            text,
  plan_updated_at_ms double precision,
  plan_log           jsonb,
  absent             jsonb,
  extra              jsonb
);

-- The latest coach answer of each conversation, kept 14 days so the app can fetch one it missed.
-- events: the answer's stream as the app folds it (src/lib/chat-fold.ts), a document.
CREATE TABLE chat_runs (
  owner         text NOT NULL,
  thread_id     text NOT NULL,
  msg_id        text NOT NULL,
  title         text NOT NULL,
  status        text NOT NULL,
  events        jsonb NOT NULL,
  started_at_ms double precision NOT NULL,
  ended_at_ms   double precision,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, thread_id)
);
CREATE INDEX chat_runs_updated_at_idx ON chat_runs (updated_at);

-- A conversation with the coach as the model needs it to go on: it is only ever resumed for its owner.
CREATE TABLE agent_sessions (
  session_id text PRIMARY KEY,
  owner      text NOT NULL,
  messages   jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_sessions_updated_at_idx ON agent_sessions (updated_at);

-- The plan Claude proposed and nobody applied yet, one per person: a document.
CREATE TABLE plan_drafts (
  owner text PRIMARY KEY,
  plan  jsonb NOT NULL,
  at_ms double precision NOT NULL
);

-- The boards between the people of one copy. Opt in: a person is on them only while they have a row here,
-- and leaving deletes it. Nothing else is stored: the boards are computed from each member's logbook at
-- every read. sex: the DOTS curve of the strength board (null: on the discipline board only).
CREATE TABLE board_members (
  owner         text PRIMARY KEY,
  name          text NOT NULL,
  sex           text CHECK (sex IN ('m', 'f')),
  joined_at_ms  double precision NOT NULL,
  updated_at_ms double precision NOT NULL
);

-- Open screens follow every write to the logbook, whoever makes it.
SELECT live_table('workouts');
SELECT live_table('workout_entries');
SELECT live_table('workout_sets');
SELECT live_table('body_logs');
SELECT live_table('plans');
SELECT live_table('settings');
