-- What the app holds. Every row belongs to an owner (the access label), but the foods shared by everyone:
-- the Ciqual table and the products read from Open Food Facts. Days are "YYYY-MM-DD" as text, where the
-- person is. Energy is in kcal, body weight in kg, food in grams or millilitres, whatever the units they
-- read. Table names stay unqualified: they land in the app's own Postgres schema.

-- Foods: owner NULL for the shared ones, an owner for the custom foods.
CREATE TABLE foods (
  id                  text PRIMARY KEY,
  owner               text,
  source              text NOT NULL,
  barcode             text,
  -- a product: as its label says; Ciqual: in French, and in English in name_en
  name                text NOT NULL,
  name_en             text,
  brand               text,
  basis               text NOT NULL DEFAULT '100g',
  per100              jsonb NOT NULL,
  servings            jsonb NOT NULL DEFAULT '[]'::jsonb,
  default_serving_id  text,
  image_url           text,
  complete            boolean NOT NULL DEFAULT true,
  energy_check        text NOT NULL DEFAULT 'unknown',
  state               text,
  search_text         text NOT NULL DEFAULT '',
  search_text_en      text,
  base_food_id        text,
  -- where the kcal figure comes from; NULL: the label
  kcal_origin         text,
  missing_macros      jsonb,
  fetched_at          timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  deleted_at          timestamptz
);
CREATE INDEX foods_barcode_idx ON foods (barcode);
CREATE INDEX foods_owner_barcode_idx ON foods (owner, barcode);
CREATE INDEX foods_source_idx ON foods (source);
CREATE INDEX foods_deleted_idx ON foods (deleted_at) WHERE deleted_at IS NOT NULL;

-- The log. Every line is a snapshot: name and nutrients as computed when it was logged, so a food
-- corrected later never changes the past. A deleted line stays a week with the time it was deleted, so
-- Undo brings back the very same one.
CREATE TABLE entries (
  id                 text PRIMARY KEY,
  owner              text NOT NULL,
  day                text NOT NULL,
  meal               text NOT NULL,
  food_id            text,
  name               text NOT NULL,
  brand              text,
  source             text NOT NULL,
  state              text,
  estimated          boolean NOT NULL DEFAULT false,
  quantity           double precision NOT NULL,
  unit               text NOT NULL,
  serving_id         text,
  serving_label      text,
  amount             double precision,
  basis              text,
  nutrients          jsonb NOT NULL,
  saved_meal_id      text,
  -- a recipe of the book (src/food/recipes/, no table) or of own_recipes
  recipe_id          text,
  -- lines written together: a saved meal, a recipe, a copied meal
  batch_id           text,
  -- a quick add without its protein: counted as 0, and the day says "1 item without protein"
  protein_unknown    boolean NOT NULL DEFAULT false,
  -- a quick add without carbs nor fat: stored as 0, shown as unknown
  carbs_fat_unknown  boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz
);
CREATE INDEX entries_owner_day_idx ON entries (owner, day);
CREATE INDEX entries_owner_batch_idx ON entries (owner, batch_id);
CREATE INDEX entries_owner_food_idx ON entries (owner, food_id);
CREATE INDEX entries_owner_created_live_idx ON entries (owner, created_at) WHERE deleted_at IS NULL;
CREATE INDEX entries_owner_recipe_live_idx ON entries (owner, recipe_id) WHERE recipe_id IS NOT NULL AND deleted_at IS NULL;
-- the purge looks for old deleted rows across every owner
CREATE INDEX entries_deleted_idx ON entries (deleted_at) WHERE deleted_at IS NOT NULL;

-- The owner's use of each food, computed again from entries on every write.
CREATE TABLE food_usage (
  owner            text NOT NULL,
  food_id          text NOT NULL,
  last_quantity    double precision NOT NULL,
  last_unit        text NOT NULL,
  last_serving_id  text,
  count            integer NOT NULL DEFAULT 0,
  last_used_at     timestamptz NOT NULL,
  meal_counts      jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (owner, food_id)
);

CREATE TABLE saved_meals (
  id            text PRIMARY KEY,
  owner         text NOT NULL,
  name          text NOT NULL,
  default_meal  text,
  items         jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);
CREATE INDEX saved_meals_owner_idx ON saved_meals (owner);
CREATE INDEX saved_meals_deleted_idx ON saved_meals (deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE weights (
  owner       text NOT NULL,
  day         text NOT NULL,
  kg          double precision NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, day)
);

-- Targets with the day each one starts, goal and pace, kitchen, reminder. No row: their answers to the
-- questions of module.json, else neutral.
CREATE TABLE food_settings (
  owner       text PRIMARY KEY,
  settings    jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- The owner's layer over any food: portions of their own ("1 banana = 90 g"), the state they weigh it in,
-- their short name for it and the words they search it with. NULL: the food's own.
CREATE TABLE food_servings (
  owner               text NOT NULL,
  food_id             text NOT NULL,
  servings            jsonb NOT NULL DEFAULT '[]'::jsonb,
  default_serving_id  text,
  state               text,
  search_text         text,
  aka                 text,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, food_id)
);

CREATE TABLE day_marks (
  owner       text NOT NULL,
  day         text NOT NULL,
  complete    boolean NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, day)
);

-- Their word on a recipe, of the book or their own: 'keep' is suggested first, 'drop' never.
CREATE TABLE recipe_ratings (
  owner       text NOT NULL,
  recipe_id   text NOT NULL,
  rating      text NOT NULL CHECK (rating IN ('keep', 'drop')),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, recipe_id)
);

-- Their own recipes: the contract's Recipe without its id (ingredients point to foods).
CREATE TABLE own_recipes (
  id          text PRIMARY KEY,
  owner       text NOT NULL,
  recipe      jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX own_recipes_owner_idx ON own_recipes (owner);

-- Open Food Facts text searches, by country and normalised query, kept 24 h.
CREATE TABLE remote_search_cache (
  query_key   text PRIMARY KEY,
  food_ids    jsonb NOT NULL,
  fetched_at  timestamptz NOT NULL DEFAULT now()
);

-- For the other apps of the same database, read only: the weigh-in of each day, in kg, as logged. Its
-- columns are declared in src/db/published.ts and never change: a new shape is a new view.
CREATE VIEW body_weights AS
  SELECT owner, day, kg, created_at AS logged_at
  FROM weights;

-- Open screens hear of these. Not of food_usage (always written with entries) nor of the shared caches.
SELECT live_table('entries');
SELECT live_table('foods');
SELECT live_table('food_servings');
SELECT live_table('saved_meals');
SELECT live_table('weights');
SELECT live_table('food_settings');
SELECT live_table('day_marks');
SELECT live_table('recipe_ratings');
SELECT live_table('own_recipes');
