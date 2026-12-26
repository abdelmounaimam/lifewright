-- The tables of the app. Names stay unqualified: they land in its own Postgres schema.
-- Every table has an owner. A day is text, YYYY-MM-DD, and an hour is text, HH:MM, where the person lives.
-- What nobody said is null. Something removed keeps its row, so that Undo brings it back.
-- Once a database has run this file it never changes: the next change is 0101_<what>.sql.

-- One advert, as one site or one person gave it. The same home on three sites is three rows, two of them
-- joined to the first: taking one apart is emptying its joined_to, and every fact is still where it was.
CREATE TABLE homes (
  id            text PRIMARY KEY,
  owner         text NOT NULL,
  -- "<site>:<its id>" when their computer found it
  source_id     text,
  url           text,
  -- the address without what a shared link carries: the same page is kept once
  url_key       text,
  site          text,
  title         text,
  place         text,
  address       text,
  lat           double precision,
  lng           double precision,
  rent          double precision,
  charges       double precision,
  rent_all      double precision,
  bills         double precision,
  fee           double precision,
  deposit       double precision,
  surface       double precision,
  rooms         double precision,
  furnished     boolean,
  floor         text,
  energy        text,
  available_on  text CHECK (available_on ~ '^\d{4}-\d{2}-\d{2}$'),
  landlord      text CHECK (landlord IN ('private', 'agency')),
  description   text,
  photos        jsonb,
  has           jsonb,
  has_not       jsonb,
  money_asked   text,
  -- who gave each fact: {"address": "you"}. What a person or the assistant wrote is never written over by a site
  given         jsonb NOT NULL DEFAULT '{}',
  -- a link that nobody has read yet
  unread        boolean NOT NULL DEFAULT false,
  decision      text CHECK (decision IN ('kept', 'refused')),
  reason        text,
  joined_to     text REFERENCES homes (id),
  joined_by     text CHECK (joined_by IN ('rule', 'you', 'assistant')),
  first_seen_on text NOT NULL CHECK (first_seen_on ~ '^\d{4}-\d{2}-\d{2}$'),
  last_seen_on  text NOT NULL CHECK (last_seen_on ~ '^\d{4}-\d{2}-\d{2}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  removed_at    timestamptz
);
CREATE UNIQUE INDEX homes_source_idx ON homes (owner, source_id);
CREATE UNIQUE INDEX homes_url_idx ON homes (owner, url_key);

-- Two homes that the person said are two: they are not asked about again. home_a comes before home_b.
CREATE TABLE home_pairs (
  owner  text NOT NULL,
  home_a text NOT NULL REFERENCES homes (id),
  home_b text NOT NULL REFERENCES homes (id),
  PRIMARY KEY (owner, home_a, home_b)
);

-- A travel time that someone gave. to_home is empty for where the person goes every day.
CREATE TABLE ways (
  owner     text NOT NULL,
  from_home text NOT NULL REFERENCES homes (id),
  to_home   text NOT NULL DEFAULT '',
  minutes   integer NOT NULL CHECK (minutes >= 0),
  means     text NOT NULL,
  given_by  text NOT NULL,
  PRIMARY KEY (owner, from_home, to_home)
);

-- Someone written to about a home. No step yet: the message is only prepared.
CREATE TABLE contacts (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  home_id    text NOT NULL REFERENCES homes (id),
  name       text,
  channel    text NOT NULL,
  phone      text,
  email      text,
  message    text,
  created_on text NOT NULL CHECK (created_on ~ '^\d{4}-\d{2}-\d{2}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX contacts_owner_idx ON contacts (owner, home_id);

CREATE TABLE steps (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  contact_id text NOT NULL REFERENCES contacts (id),
  kind       text NOT NULL,
  day        text NOT NULL CHECK (day ~ '^\d{4}-\d{2}-\d{2}$'),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX steps_owner_idx ON steps (owner, contact_id);

CREATE TABLE visits (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  home_id    text NOT NULL REFERENCES homes (id),
  status     text NOT NULL,
  day        text CHECK (day ~ '^\d{4}-\d{2}-\d{2}$'),
  time       text CHECK (time ~ '^\d{2}:\d{2}$'),
  minutes    integer,
  slots      jsonb NOT NULL DEFAULT '[]',
  address    text,
  address_by text,
  who        text,
  phone      text,
  note       text,
  liked      jsonb NOT NULL DEFAULT '[]',
  disliked   jsonb NOT NULL DEFAULT '[]',
  verdict    text CHECK (verdict IN ('yes', 'maybe', 'no')),
  offered_on text NOT NULL CHECK (offered_on ~ '^\d{4}-\d{2}-\d{2}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX visits_owner_idx ON visits (owner, day);

-- The papers a landlord asks for: a name, and whether it is ready. Never the paper.
CREATE TABLE papers (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  name       text NOT NULL,
  ready      boolean NOT NULL DEFAULT false,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX papers_owner_idx ON papers (owner);

-- One row per person, once they saved Settings. No row: the answers they gave at setup.
CREATE TABLE search (
  owner         text PRIMARY KEY,
  move_by       text CHECK (move_by ~ '^\d{4}-\d{2}-\d{2}$'),
  rent_max      double precision,
  surface_min   double precision,
  furnished     text NOT NULL,
  places        jsonb NOT NULL,
  daily_place   text,
  daily_lat     double precision,
  daily_lng     double precision,
  must_have     jsonb NOT NULL,
  give_up_first text
);

-- Each site read on their computer, and the last time it really answered.
CREATE TABLE sources (
  owner       text NOT NULL,
  name        text NOT NULL,
  ok          boolean NOT NULL,
  answered_at timestamptz,
  PRIMARY KEY (owner, name)
);

-- Open screens follow every write to these tables, whoever makes it.
SELECT live_table('homes');
SELECT live_table('home_pairs');
SELECT live_table('ways');
SELECT live_table('contacts');
SELECT live_table('steps');
SELECT live_table('visits');
SELECT live_table('papers');
SELECT live_table('search');
SELECT live_table('sources');
