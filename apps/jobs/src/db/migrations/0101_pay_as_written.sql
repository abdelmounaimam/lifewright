-- A pay is kept as the company writes it: by the hour, with cents, or for a year (pay_per is null then).
-- What was read before was for a year, and stays so.
ALTER TABLE offers
  ALTER COLUMN pay_min TYPE double precision,
  ALTER COLUMN pay_max TYPE double precision,
  ADD COLUMN pay_per text CHECK (pay_per IN ('hour', 'day', 'week', 'month')),
  -- the hours of a week, when the offer writes them
  ADD COLUMN pay_hours double precision CHECK (pay_hours > 0);

ALTER TABLE applications
  ALTER COLUMN pay_min TYPE double precision,
  ALTER COLUMN pay_max TYPE double precision,
  ADD COLUMN pay_per text CHECK (pay_per IN ('hour', 'day', 'week', 'month')),
  ADD COLUMN pay_hours double precision CHECK (pay_hours > 0);
