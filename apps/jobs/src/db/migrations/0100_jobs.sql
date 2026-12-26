-- The app's tables. Table names stay unqualified: they land in the app's own Postgres schema.
-- Every table has an owner, and a row points only to rows of the same owner: the keys between tables hold
-- both. A day is text, YYYY-MM-DD, never a timestamp. What the person removes is marked, not deleted: Undo
-- brings it back.
-- Once a database has run this file it never changes: the next change is 0101_<what>.sql.

CREATE TABLE companies (
  id          text PRIMARY KEY,
  owner       text NOT NULL,
  name        text NOT NULL,
  -- the name as it is compared: "Northwind Ltd." and "northwind" are the same company
  name_key    text NOT NULL,
  careers_url text,
  -- the public job board that the link names, "greenhouse:northwind"; null: none that programs may read
  board       text,
  -- followed: the computer reads its board
  followed    boolean NOT NULL DEFAULT false,
  -- the last time its board answered, and what it said when it did not
  read_at     timestamptz,
  read_found  integer,
  read_problem text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner, id),
  UNIQUE (owner, name_key)
);

CREATE TABLE offers (
  id           text PRIMARY KEY,
  owner        text NOT NULL,
  company_id   text NOT NULL,
  -- the id its source gives, "greenhouse:northwind:4821"; null: added by hand
  source_id    text,
  found_by     text NOT NULL CHECK (found_by IN ('computer', 'person', 'assistant')),
  title        text NOT NULL,
  url          text,
  place        text,
  remote       text CHECK (remote IN ('remote', 'hybrid', 'on_site')),
  -- for a year, before tax, in whole units of its currency: in won or in rupiah it does not fit in an integer
  pay_min      bigint CHECK (pay_min >= 0),
  pay_max      bigint CHECK (pay_max >= 0),
  pay_currency text,
  posted_on    text CHECK (posted_on ~ '^\d{4}-\d{2}-\d{2}$'),
  -- the day the computer saw that the company does not show the offer any more; null: it does
  closed_on    text CHECK (closed_on ~ '^\d{4}-\d{2}-\d{2}$'),
  -- what the company wrote
  body         text,
  -- why the judge kept it
  why          text,
  found_on     text NOT NULL CHECK (found_on ~ '^\d{4}-\d{2}-\d{2}$'),
  -- what the person did
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'kept', 'refused', 'applied')),
  refused_why  text,
  seen_at      timestamptz,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  removed_at   timestamptz,
  UNIQUE (owner, id),
  UNIQUE (owner, source_id),
  FOREIGN KEY (owner, company_id) REFERENCES companies (owner, id)
);
CREATE INDEX offers_owner_status_idx ON offers (owner, status);

CREATE TABLE applications (
  id            text PRIMARY KEY,
  owner         text NOT NULL,
  company_id    text NOT NULL,
  offer_id      text,
  title         text NOT NULL,
  url           text,
  place         text,
  -- where the offer was found, in a few words: what the figures by source count
  source        text,
  pay_min       bigint CHECK (pay_min >= 0),
  pay_max       bigint CHECK (pay_max >= 0),
  pay_currency  text,
  note          text,
  -- what the company waits for from the person, and until when
  waiting_for   text,
  waiting_until text CHECK (waiting_until ~ '^\d{4}-\d{2}-\d{2}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  removed_at    timestamptz,
  UNIQUE (owner, id),
  FOREIGN KEY (owner, company_id) REFERENCES companies (owner, id),
  FOREIGN KEY (owner, offer_id) REFERENCES offers (owner, id),
  CHECK (waiting_until IS NULL OR waiting_for IS NOT NULL)
);
CREATE INDEX applications_owner_idx ON applications (owner, created_at);
-- an offer has one application
CREATE UNIQUE INDEX applications_one_per_offer ON applications (owner, offer_id)
 WHERE removed_at IS NULL AND offer_id IS NOT NULL;

-- What happened to an application, a row for each step with its day: where it stands is computed from
-- them, so an interview that ended in a refusal is still an interview.
CREATE TABLE application_steps (
  id             text PRIMARY KEY,
  owner          text NOT NULL,
  application_id text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('prepared', 'sent', 'answered', 'interview', 'offer', 'refused', 'closed', 'withdrawn')),
  day            text NOT NULL CHECK (day ~ '^\d{4}-\d{2}-\d{2}$'),
  -- what proves it: nothing is ever counted as sent without it
  proof          text,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  removed_at     timestamptz,
  FOREIGN KEY (owner, application_id) REFERENCES applications (owner, id),
  CHECK (kind <> 'sent' OR length(trim(coalesce(proof, ''))) > 0)
);
CREATE INDEX application_steps_idx ON application_steps (owner, application_id);

-- What the person knows to be true of their own work: a fact in one line, or a story told in full.
CREATE TABLE facts (
  id           text PRIMARY KEY,
  owner        text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('fact', 'story')),
  title        text NOT NULL,
  body         text,
  proof        text,
  -- the day they said it is true; null: written down, not confirmed
  confirmed_on text CHECK (confirmed_on ~ '^\d{4}-\d{2}-\d{2}$'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  removed_at   timestamptz,
  UNIQUE (owner, id)
);

CREATE TABLE texts (
  id             text PRIMARY KEY,
  owner          text NOT NULL,
  application_id text NOT NULL,
  channel        text NOT NULL CHECK (channel IN ('form', 'letter', 'email', 'message')),
  -- the question it answers; null: it stands alone
  question       text,
  max_chars      integer CHECK (max_chars > 0),
  written_by     text NOT NULL CHECK (written_by IN ('person', 'assistant')),
  draft          text NOT NULL,
  -- the words of the person when they changed the draft, and what was sent
  final          text,
  -- who wrote down the words of the person: themselves, or their assistant from a conversation
  final_by       text CHECK (final_by IN ('person', 'assistant')),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'agreed', 'sent')),
  -- what it was before it left: a sending that is taken back never makes a yes of its own
  before_sent    text CHECK (before_sent IN ('draft', 'agreed')),
  sent_on        text CHECK (sent_on ~ '^\d{4}-\d{2}-\d{2}$'),
  -- the step that says it left: it goes and comes back with it
  sent_step      text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  removed_at     timestamptz,
  UNIQUE (owner, id),
  FOREIGN KEY (owner, application_id) REFERENCES applications (owner, id),
  CHECK ((status = 'sent') = (sent_on IS NOT NULL))
);
CREATE INDEX texts_owner_idx ON texts (owner, application_id);

-- The facts a text states, each with the fact of the person it rests on, or with none.
CREATE TABLE text_facts (
  id       text PRIMARY KEY,
  owner    text NOT NULL,
  text_id  text NOT NULL,
  place    integer NOT NULL,
  says     text NOT NULL,
  fact_id  text,
  FOREIGN KEY (owner, text_id) REFERENCES texts (owner, id),
  FOREIGN KEY (owner, fact_id) REFERENCES facts (owner, id)
);
CREATE INDEX text_facts_idx ON text_facts (owner, text_id);

-- What the person thinks of a text, from 1 to 5 on six axes. A new mark is a new row: the last one counts,
-- the others are its history.
CREATE TABLE text_marks (
  id          text PRIMARY KEY,
  owner       text NOT NULL,
  text_id     text NOT NULL,
  truth       integer CHECK (truth BETWEEN 1 AND 5),
  relevance   integer CHECK (relevance BETWEEN 1 AND 5),
  story       integer CHECK (story BETWEEN 1 AND 5),
  honesty     integer CHECK (honesty BETWEEN 1 AND 5),
  specificity integer CHECK (specificity BETWEEN 1 AND 5),
  tone        integer CHECK (tone BETWEEN 1 AND 5),
  comment     text,
  -- the sentence or the text as they would have written it
  rewrite     text,
  marked_on   text NOT NULL CHECK (marked_on ~ '^\d{4}-\d{2}-\d{2}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  removed_at  timestamptz,
  FOREIGN KEY (owner, text_id) REFERENCES texts (owner, id)
);
CREATE INDEX text_marks_idx ON text_marks (owner, text_id);

-- One row per person, once they changed something in Settings. `answers` holds only what they changed, by
-- the id of its question in module.json: the rest is what they answered at setup.
CREATE TABLE settings (
  owner           text PRIMARY KEY,
  answers         jsonb NOT NULL DEFAULT '{}',
  -- which of the questions that leave offers out they answered here, with nothing too
  said            jsonb NOT NULL DEFAULT '[]',
  -- words and signs that no text of theirs may have
  never_words     jsonb NOT NULL DEFAULT '[]',
  -- whether the assistant may prepare a text that nobody asked for
  prepare_unasked boolean NOT NULL DEFAULT false
);

-- What a rule left out at the last look by its title or its pay, for the person to see. One row a person,
-- written again by each look.
CREATE TABLE last_look (
  owner    text PRIMARY KEY,
  left_out jsonb NOT NULL DEFAULT '[]'
);

-- Open screens follow every write to these tables, whoever makes it.
SELECT live_table('companies');
SELECT live_table('offers');
SELECT live_table('applications');
SELECT live_table('application_steps');
SELECT live_table('facts');
SELECT live_table('texts');
SELECT live_table('text_facts');
SELECT live_table('text_marks');
SELECT live_table('settings');
SELECT live_table('last_look');
