CREATE TABLE thing (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CONSTRAINT thing_name_check CHECK (name <> ''),
    email TEXT,
    code TEXT UNIQUE,
    flag INTEGER NOT NULL DEFAULT 0 CONSTRAINT thing_flag_check CHECK (flag IN (0, 1)),
    parent_id INTEGER REFERENCES thing (id)
) STRICT;

CREATE UNIQUE INDEX thing_email_key ON thing (lower(email));

CREATE TABLE pair (
    one INTEGER,
    two INTEGER,
    PRIMARY KEY (one, two)
) STRICT;
