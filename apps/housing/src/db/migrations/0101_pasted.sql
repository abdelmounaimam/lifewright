-- What the person pasted in the app: a link alone leaves it null, a message is kept as it came.
ALTER TABLE homes ADD COLUMN pasted text;
