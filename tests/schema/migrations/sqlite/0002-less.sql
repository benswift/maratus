-- A deleted column, so that there's a gap in the numbers of the columns
ALTER TABLE book DROP COLUMN gone;
ALTER TABLE book ADD COLUMN shelf TEXT NOT NULL DEFAULT '';
