-- Who can sign in, and the people that the site presents.
--
-- The constraints have the names that PostgreSQL would give them, so that a program gets the
-- same name from both databases. AUTOINCREMENT keeps SQLite from giving the id of a deleted row
-- to a new one, which a page that's still open on the old one would then change.

CREATE TABLE account (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    role TEXT NOT NULL CONSTRAINT account_role_check CHECK (role IN ('viewer', 'editor', 'admin')),
    active INTEGER NOT NULL DEFAULT 1 CONSTRAINT account_active_check CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE person (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Goes up with each change. A write names the version that it saw.
    version INTEGER NOT NULL DEFAULT 1,
    owner_id INTEGER NOT NULL REFERENCES account (id),
    state TEXT NOT NULL DEFAULT 'draft'
        CONSTRAINT person_state_check CHECK (state IN ('draft', 'published')),
    name TEXT NOT NULL CONSTRAINT person_name_check CHECK (name <> ''),
    email TEXT,
    job TEXT NOT NULL DEFAULT '',
    -- A day such as 2026-03-01. `date` gives anything else back changed, or as NULL.
    joined_on TEXT CONSTRAINT person_joined_on_check CHECK (joined_on IS date(joined_on)),
    -- Markdown
    biography TEXT NOT NULL DEFAULT '',
    -- Microseconds since 1970
    changed_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX person_email_key ON person (lower(email));
CREATE INDEX person_owner_id_idx ON person (owner_id);
