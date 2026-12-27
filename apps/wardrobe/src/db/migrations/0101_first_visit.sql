-- The steps of the first visit that are behind them, whatever they said: opened again, the app goes on after these.

ALTER TABLE profiles ADD COLUMN passed jsonb NOT NULL DEFAULT '[]';
