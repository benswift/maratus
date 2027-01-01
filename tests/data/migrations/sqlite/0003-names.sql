-- Tables with names that are used for something else in Cinch or maratus/data/table.

CREATE TABLE field (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    flags INTEGER NOT NULL DEFAULT 0 CONSTRAINT field_flags_check CHECK (flags IN (0, 1))
) STRICT;

CREATE TABLE option (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Values that can't be used as names without a change
    type TEXT NOT NULL CONSTRAINT option_type_check CHECK (type IN ('', '2026', 'case', 'Not yet!')),
    field_id INTEGER REFERENCES field (id)
) STRICT;

CREATE TABLE module (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    line_2 TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL GENERATED ALWAYS AS (length(line_2))
) STRICT;

CREATE TABLE date (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT CONSTRAINT date_date_check CHECK (date IS date(date))
) STRICT;

CREATE TABLE "table" (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seats INTEGER NOT NULL
) STRICT;
