-- The app's tables. Table names stay unqualified: they land in the app's own Postgres schema.
-- Every row has an owner; a day is text, YYYY-MM-DD. What is made of parts that are always read together (the colours
-- of a piece, the places of an outfit) is one jsonb value, whose shape is in the contract.ts next to its service.
-- A file is named by the id the frame gave it: the frame keeps the bytes of what a row names.
-- Once a database has run this file it never changes: the next change is 0101_<what>.sql.

-- ---------- The rack ----------

CREATE TABLE pieces (
  id          text PRIMARY KEY,
  owner       text NOT NULL,
  category    text NOT NULL CHECK (category IN
    ('shoes', 'trousers', 'skirts', 'dresses', 'knits', 'tees', 'shirts', 'coats', 'jackets')),
  name        text NOT NULL,
  brand       text NOT NULL,
  group_name  text NOT NULL,
  price       double precision CHECK (price >= 0),
  currency    text NOT NULL,
  -- when the price and the sizes were read or typed
  read_day    text NOT NULL CHECK (read_day ~ '^\d{4}-\d{2}-\d{2}$'),
  url         text,
  material    text NOT NULL,
  fit         text NOT NULL,
  visual      text NOT NULL,
  style       text NOT NULL CHECK (style IN ('casual', 'gym')),
  owned       boolean NOT NULL,
  note        text NOT NULL,
  colours     jsonb NOT NULL,
  source      text NOT NULL CHECK (source IN ('link', 'picture', 'typed', 'assistant')),
  away        boolean NOT NULL DEFAULT false,
  -- the person of the same copy who put it there while dressing the owner
  added_by    text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- removed, not deleted: Undo brings it back. Someone who dresses the owner only brings back what they removed
  removed_at  timestamptz,
  removed_by  text
);
CREATE INDEX pieces_owner_idx ON pieces (owner, created_at);

-- What was read from a link or a picture, until the person keeps it. A week, then it goes.
CREATE TABLE drafts (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  source     text NOT NULL CHECK (source IN ('link', 'picture')),
  url        text,
  found      jsonb NOT NULL,
  photos     jsonb NOT NULL,
  problem    text,
  cost_usd   double precision NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX drafts_owner_idx ON drafts (owner, created_at);

-- ---------- The person ----------

CREATE TABLE profiles (
  owner        text PRIMARY KEY,
  gender       text CHECK (gender IN ('man', 'woman', 'unspecified')),
  -- the day they said they are an adult and that the photos are theirs. No photo and no picture before it
  adult_day    text CHECK (adult_day ~ '^\d{4}-\d{2}-\d{2}$'),
  measurements jsonb NOT NULL,
  proportions  jsonb,
  -- what they changed; the rest is what they answered at setup
  sizes        jsonb NOT NULL,
  style        jsonb NOT NULL,
  done_at      timestamptz,
  -- how many times each of the four photos was removed: one that was being checked meanwhile is not kept
  photo_removals jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE reference_photos (
  owner        text NOT NULL,
  slot         integer NOT NULL CHECK (slot BETWEEN 1 AND 4),
  picture      jsonb NOT NULL,
  day          text NOT NULL CHECK (day ~ '^\d{4}-\d{2}-\d{2}$'),
  photo_check  jsonb NOT NULL,
  PRIMARY KEY (owner, slot)
);

-- What they chose in Settings, over what they answered at setup: only the changed fields are here.
CREATE TABLE choices (
  owner  text PRIMARY KEY,
  chosen jsonb NOT NULL
);

-- ---------- Outfits and their pictures ----------

CREATE TABLE outfits (
  id              text PRIMARY KEY,
  owner           text NOT NULL,
  -- who asked for it: the owner, or someone who dresses them. The price is counted in their month
  made_by         text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  status          text NOT NULL CHECK (status IN ('flat', 'queued', 'running', 'done', 'failed')),
  slots           jsonb NOT NULL,
  -- the pieces as they were then: which ones are in a picture never changes afterwards
  pieces          jsonb NOT NULL,
  note            text NOT NULL,
  setting         text NOT NULL CHECK (setting IN ('studio', 'street')),
  angle           text NOT NULL CHECK (angle IN ('front', 'three_quarter', 'back')),
  quality         text NOT NULL CHECK (quality IN ('low', 'medium', 'high')),
  parent_id       text,
  -- another view, a changed piece: the picture of the parent is given to the model
  uses_parent     boolean NOT NULL DEFAULT false,
  changed_slot    text,
  picture         jsonb,
  hotspots        jsonb NOT NULL,
  approved        boolean NOT NULL DEFAULT false,
  liked           boolean NOT NULL DEFAULT false,
  person_mode     text,
  -- what makes two requests the same one: see the index below
  request_key     text NOT NULL,
  queued_at       timestamptz,
  started_at      timestamptz,
  -- the worker that makes it says it is alive: a running outfit whose beat stops was cut
  beat_at         timestamptz,
  failure         text,
  expected_usd    double precision,
  cost_usd        double precision NOT NULL DEFAULT 0,
  conversation_id text,
  removed_at      timestamptz,
  removed_by      text
);
CREATE INDEX outfits_owner_idx ON outfits (owner, created_at);
CREATE INDEX outfits_made_by_idx ON outfits (made_by, status);
CREATE INDEX outfits_queue_idx ON outfits (queued_at) WHERE status IN ('queued', 'running');
-- Two taps never make two pictures: while one is waiting or being made, the same request finds it.
CREATE UNIQUE INDEX outfits_one_request ON outfits (made_by, request_key)
  WHERE status IN ('queued', 'running');

-- What was billed, one row a call to the image service, in dollars. Never changed afterwards.
CREATE TABLE spending (
  id       text PRIMARY KEY,
  owner    text NOT NULL,
  spent_at timestamptz NOT NULL DEFAULT now(),
  -- YYYY-MM in the person's time zone
  month    text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  what     text NOT NULL CHECK (what IN ('picture', 'markers', 'piece', 'photo')),
  about    text,
  model    text NOT NULL,
  usd      double precision NOT NULL CHECK (usd >= 0),
  -- true: nobody knows what was billed (a line cut, the app stopped, an answer without its count): the price expected
  uncertain boolean NOT NULL DEFAULT false
);
CREATE INDEX spending_owner_idx ON spending (owner, month);

CREATE TABLE collections (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  name       text NOT NULL,
  -- in the order they were put in
  outfit_ids jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX collections_owner_idx ON collections (owner, updated_at);

CREATE TABLE purchases (
  owner    text NOT NULL,
  piece_id text NOT NULL,
  colour   text NOT NULL,
  day      text NOT NULL CHECK (day ~ '^\d{4}-\d{2}-\d{2}$'),
  price    double precision,
  currency text NOT NULL,
  PRIMARY KEY (owner, piece_id, colour)
);

-- ---------- Friends ----------

CREATE TABLE vote_links (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  token      text NOT NULL UNIQUE,
  title      text,
  by_name    text NOT NULL,
  outfit_ids jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ends_at    timestamptz NOT NULL,
  revoked_at timestamptz,
  removed_at timestamptz
);
CREATE INDEX vote_links_owner_idx ON vote_links (owner, created_at);

-- owner: whose link it is. visitor: a random id kept in a signed cookie. network: a keyed hash of the address, for
-- the limit against robots, emptied after a day.
CREATE TABLE vote_visits (
  link_id    text NOT NULL REFERENCES vote_links (id) ON DELETE CASCADE,
  visitor    text NOT NULL,
  owner      text NOT NULL,
  opened_at  timestamptz NOT NULL DEFAULT now(),
  voted_at   timestamptz,
  network    text,
  liked      jsonb,
  disliked   jsonb,
  podium     jsonb,
  PRIMARY KEY (link_id, visitor)
);
CREATE INDEX vote_visits_network_idx ON vote_visits (link_id, network);

-- Someone of the same copy who dresses the owner. Asked by the owner, answered by the stylist.
CREATE TABLE stylings (
  id          text PRIMARY KEY,
  owner       text NOT NULL,
  stylist     text NOT NULL,
  status      text NOT NULL CHECK (status IN ('waiting', 'accepted', 'declined', 'ended')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz
);
CREATE UNIQUE INDEX stylings_one ON stylings (owner, stylist) WHERE status IN ('waiting', 'accepted');
CREATE INDEX stylings_stylist_idx ON stylings (stylist, status);

CREATE TABLE suggestions (
  id          text PRIMARY KEY,
  owner       text NOT NULL,
  stylist     text NOT NULL,
  title       text NOT NULL,
  outfit_ids  jsonb NOT NULL,
  status      text NOT NULL CHECK (status IN ('waiting', 'accepted', 'declined')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX suggestions_owner_idx ON suggestions (owner, status);

-- ---------- The stylist of the app ----------

CREATE TABLE stylist_conversations (
  id           text PRIMARY KEY,
  owner        text NOT NULL,
  title        text,
  input_tokens integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  removed_at   timestamptz
);
CREATE INDEX stylist_conversations_owner_idx ON stylist_conversations (owner, updated_at);

-- blocks: what the screen shows. transcript: the same exchange as the model needs it to go on.
CREATE TABLE stylist_messages (
  id              text PRIMARY KEY,
  owner           text NOT NULL,
  conversation_id text NOT NULL REFERENCES stylist_conversations (id) ON DELETE CASCADE,
  position        integer NOT NULL,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  blocks          jsonb NOT NULL,
  transcript      jsonb NOT NULL,
  context         jsonb,
  feedback        text CHECK (feedback IN ('up', 'down')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, position)
);

CREATE TABLE stylist_runs (
  id              text PRIMARY KEY,
  owner           text NOT NULL,
  conversation_id text NOT NULL REFERENCES stylist_conversations (id) ON DELETE CASCADE,
  message_id      text NOT NULL,
  status          text NOT NULL CHECK (status IN ('running', 'done', 'stopped', 'interrupted', 'failed')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  cost_usd        double precision NOT NULL DEFAULT 0
);
-- One answer at a time in a conversation.
CREATE UNIQUE INDEX stylist_runs_one ON stylist_runs (conversation_id) WHERE status = 'running';

CREATE TABLE stylist_looks (
  id              text PRIMARY KEY,
  owner           text NOT NULL,
  conversation_id text NOT NULL REFERENCES stylist_conversations (id) ON DELETE CASCADE,
  items           jsonb NOT NULL,
  outer_open      boolean NOT NULL,
  why             text NOT NULL,
  outfit_id       text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stylist_looks_conversation_idx ON stylist_looks (conversation_id);

CREATE TABLE stylist_series (
  id              text PRIMARY KEY,
  owner           text NOT NULL,
  conversation_id text NOT NULL REFERENCES stylist_conversations (id) ON DELETE CASCADE,
  title           text NOT NULL,
  axis            text NOT NULL,
  tiles           jsonb NOT NULL,
  status          text NOT NULL CHECK (status IN ('proposed', 'generating', 'voted')),
  vote            jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stylist_series_conversation_idx ON stylist_series (conversation_id);

-- What they like and refuse, in a few words each: the stylist of the app and the assistant share them.
CREATE TABLE taste_notes (
  id         text PRIMARY KEY,
  owner      text NOT NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE INDEX taste_notes_owner_idx ON taste_notes (owner, created_at);

-- ---------- Open screens follow every write, whoever makes it ----------

SELECT live_table(name) FROM unnest(ARRAY['pieces', 'drafts', 'profiles', 'reference_photos', 'choices', 'outfits',
  'spending', 'collections', 'purchases', 'vote_links', 'vote_visits', 'stylings', 'suggestions',
  'stylist_conversations', 'stylist_messages', 'stylist_runs', 'stylist_looks', 'stylist_series', 'taste_notes']) AS name;

-- The one who dresses someone follows the outfits they made, the invitations and what they suggested: the row
-- belongs to the other person, so the frame's trigger does not tell them.
CREATE FUNCTION notify_stylist() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  who text := CASE WHEN TG_TABLE_NAME = 'outfits' THEN to_jsonb(NEW) ->> 'made_by' ELSE to_jsonb(NEW) ->> 'stylist' END;
BEGIN
  IF who <> NEW.owner THEN
    PERFORM pg_notify('life_changes', json_build_object(
      'schema', TG_TABLE_SCHEMA, 'table', TG_TABLE_NAME, 'owner', who)::text);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tell_stylist AFTER INSERT OR UPDATE ON outfits FOR EACH ROW EXECUTE FUNCTION notify_stylist();
CREATE TRIGGER tell_stylist AFTER INSERT OR UPDATE ON stylings FOR EACH ROW EXECUTE FUNCTION notify_stylist();
CREATE TRIGGER tell_stylist AFTER INSERT OR UPDATE ON suggestions FOR EACH ROW EXECUTE FUNCTION notify_stylist();
