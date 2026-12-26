-- What the app holds. Every row belongs to an owner (the access label); no query ever reads across owners.
-- Amounts are integers in the smallest unit of the currency, bigint because in some currencies a salary
-- does not fit in an integer. Days are "YYYY-MM-DD" and months "YYYY-MM" as text: they sort and compare
-- as strings. Table names stay unqualified: they land in the app's own Postgres schema.

-- Bank accounts and pockets. `id` is the provider's stable id; `role` is what the pocket is for.
-- The IBAN is stored masked only.
CREATE TABLE fin_accounts (
  owner           text NOT NULL,
  id              text NOT NULL,
  provider        text NOT NULL,
  name            text NOT NULL,
  iban            text,
  currency        text NOT NULL,
  type            text NOT NULL CHECK (type IN ('current', 'savings', 'pocket')),
  role            text NOT NULL DEFAULT 'other',
  balance_cents   bigint NOT NULL DEFAULT 0,
  available_cents bigint,
  balance_as_of   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);

-- Bank lines, normalized, plus what the app and the owner add (category, note, flags). What the bank sent
-- is not kept: it names the accounts of other people.
CREATE TABLE fin_transactions (
  owner             text NOT NULL,
  id                text NOT NULL,
  account_id        text NOT NULL,
  booking_date      text NOT NULL CHECK (booking_date ~ '^\d{4}-\d{2}-\d{2}$'),
  value_date        text NOT NULL,
  amount_cents      bigint NOT NULL,
  currency          text NOT NULL,
  description       text NOT NULL,
  counterparty      text,
  merchant          text NOT NULL,
  merchant_key      text NOT NULL,
  mcc               text,
  status            text NOT NULL CHECK (status IN ('booked', 'pending')),
  internal_transfer boolean NOT NULL DEFAULT false,
  category          text NOT NULL,
  confidence        real NOT NULL DEFAULT 0,
  user_categorized  boolean NOT NULL DEFAULT false,
  note              text,
  -- the pocket the person picked for a move whose line does not name it, a fin_accounts id
  pocket_id         text,
  exceptional       boolean NOT NULL DEFAULT false,
  is_salary         boolean NOT NULL DEFAULT false,
  is_debt_repayment boolean NOT NULL DEFAULT false,
  -- isDebtRepayment set by hand: the matchers never change it back
  debt_user_set     boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);
CREATE INDEX fin_transactions_owner_day_idx ON fin_transactions (owner, booking_date DESC, id DESC);
CREATE INDEX fin_transactions_owner_merchant_idx ON fin_transactions (owner, merchant_key);
CREATE INDEX fin_transactions_owner_account_day_idx ON fin_transactions (owner, account_id, booking_date);

-- End of day booked balance per account.
CREATE TABLE fin_daily_balances (
  owner        text NOT NULL,
  account_id   text NOT NULL,
  day          text NOT NULL,
  amount_cents bigint NOT NULL,
  PRIMARY KEY (owner, account_id, day)
);

-- "Always" categorisations: merchantKey -> category, applied before every other rule.
CREATE TABLE fin_merchant_rules (
  owner        text NOT NULL,
  merchant_key text NOT NULL,
  category     text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, merchant_key)
);

-- The plan, versioned: a change is a new row (effective from a month, with its reason).
CREATE TABLE fin_plan_versions (
  owner               text NOT NULL,
  id                  text NOT NULL,
  effective_month     text NOT NULL CHECK (effective_month ~ '^\d{4}-\d{2}$'),
  lines               jsonb NOT NULL,
  savings_target_cents bigint NOT NULL,
  debt_target_cents   bigint NOT NULL,
  expected_net_cents  bigint NOT NULL,
  reason              text NOT NULL,
  -- what wrote it: a plan change, a one-off move between envelopes for one month, or the version that puts
  -- the plan back the month after. Never guessed from the reason, which is free text.
  kind                text NOT NULL DEFAULT 'plan' CHECK (kind IN ('plan', 'move', 'move_revert')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);
CREATE INDEX fin_plan_versions_owner_month_idx ON fin_plan_versions (owner, effective_month, created_at);

-- Settings (contract Settings), one JSON document per owner. Its presence means "seeded".
CREATE TABLE fin_settings (
  owner      text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fin_goals (
  owner        text NOT NULL,
  id           text NOT NULL,
  kind         text NOT NULL,
  name         text NOT NULL,
  target_cents bigint NOT NULL,
  target_day   text,
  account_id   text,
  manual_cents bigint NOT NULL DEFAULT 0,
  active_from  text,
  priority     integer NOT NULL DEFAULT 10,
  note         text,
  archived     boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);

-- What the bank does not see: cash repayments, assets elsewhere, income or spending outside the bank.
CREATE TABLE fin_manual_entries (
  owner        text NOT NULL,
  id           text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('debt_repayment', 'asset', 'income', 'expense')),
  day          text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  label        text NOT NULL,
  envelope     text,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);

-- Money expected in or out on a date (a bonus, a passport), matched to a bank line later.
CREATE TABLE fin_expected_events (
  owner         text NOT NULL,
  id            text NOT NULL,
  direction     text NOT NULL CHECK (direction IN ('in', 'out')),
  day           text NOT NULL,
  amount_cents  bigint NOT NULL CHECK (amount_cents >= 0),
  label         text NOT NULL,
  exceptional   boolean NOT NULL DEFAULT false,
  matched_tx_id text,
  -- its match marked the bank line exceptional: deleting the event puts the line back as a regular one
  set_exceptional boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);

-- Closed months (contract MonthClose as JSON), written once the day after payday.
CREATE TABLE fin_month_closes (
  owner     text NOT NULL,
  month     text NOT NULL,
  data      jsonb NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, month)
);

CREATE TABLE fin_review_answers (
  owner       text NOT NULL,
  month       text NOT NULL,
  envelope    text NOT NULL,
  worth_it    text NOT NULL CHECK (worth_it IN ('more', 'same', 'less')),
  answered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, month, envelope)
);

-- Every nudge seen, pushed or dismissed, so none is ever pushed twice.
CREATE TABLE fin_nudge_log (
  owner         text NOT NULL,
  key           text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  pushed_at     timestamptz,
  dismissed_at  timestamptz,
  PRIMARY KEY (owner, key)
);

-- Where the planned net worth starts: the engine derives every later month from the plan.
CREATE TABLE fin_trajectory (
  owner          text NOT NULL,
  month          text NOT NULL,
  net_worth_cents bigint NOT NULL,
  PRIMARY KEY (owner, month)
);

-- Every bank sync: freshness, errors, and the PSD2 budget of unattended accesses (4 per 24 h).
CREATE TABLE fin_sync_runs (
  id            bigserial PRIMARY KEY,
  owner         text NOT NULL,
  provider      text NOT NULL,
  mode          text NOT NULL CHECK (mode IN ('unattended', 'attended', 'backfill')),
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  ok            boolean,
  error_code    text,
  error_message text,
  added         integer NOT NULL DEFAULT 0,
  updated       integer NOT NULL DEFAULT 0
);
CREATE INDEX fin_sync_runs_owner_started_idx ON fin_sync_runs (owner, started_at DESC);

-- The bank session of an owner (what the provider stored, or the simulated one of the demo).
CREATE TABLE fin_bank_sessions (
  owner      text PRIMARY KEY,
  provider   text NOT NULL,
  session    jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Scheduler bookkeeping, safe with two instances: a job runs for a period only if its row inserts
-- (weekly:2026-11-22, close:2026-12, push-day:2026-11-17), and a lease keeps two syncs of one owner apart.
CREATE TABLE fin_jobs (
  owner      text NOT NULL,
  key        text NOT NULL,
  ran_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, key)
);
CREATE TABLE fin_leases (
  owner       text NOT NULL,
  name        text NOT NULL,
  holder      text NOT NULL,
  until       timestamptz NOT NULL,
  PRIMARY KEY (owner, name)
);

-- Open screens follow every write to these tables, whoever makes it. Left out: fin_sync_runs, fin_jobs,
-- fin_leases and fin_bank_sessions, the machinery of a sync. What a sync brings is in the others.
SELECT live_table('fin_accounts');
SELECT live_table('fin_transactions');
SELECT live_table('fin_daily_balances');
SELECT live_table('fin_merchant_rules');
SELECT live_table('fin_plan_versions');
SELECT live_table('fin_settings');
SELECT live_table('fin_goals');
SELECT live_table('fin_manual_entries');
SELECT live_table('fin_expected_events');
SELECT live_table('fin_month_closes');
SELECT live_table('fin_review_answers');
SELECT live_table('fin_nudge_log');
SELECT live_table('fin_trajectory');
