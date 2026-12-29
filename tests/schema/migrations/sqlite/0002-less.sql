-- A number of a column that isn't there any more, before some that are
ALTER TABLE book DROP COLUMN gone;
ALTER TABLE book ADD COLUMN shelf TEXT NOT NULL DEFAULT '';
