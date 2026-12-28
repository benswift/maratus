-- Who can sign in, and who is signed in.
--
-- The constraints have the names that PostgreSQL would give them, so that a program gets the
-- same name from both databases. AUTOINCREMENT keeps SQLite from giving the id of a row that's
-- gone to a new one, which a page that's still open on the old one would then change.

CREATE TABLE account (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Goes up with each change, here and in the other tables. A change names the version that
    -- somebody saw.
    version INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    role TEXT NOT NULL CONSTRAINT account_role_check CHECK (role IN ('viewer', 'editor', 'admin')),
    active INTEGER NOT NULL DEFAULT 1 CONSTRAINT account_active_check CHECK (active IN (0, 1))
) STRICT;

CREATE UNIQUE INDEX account_name_key ON account (name);

-- The browser has a random token, and this only has its digest, so nobody can sign in with
-- what's in here.
CREATE TABLE session (
    digest TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    -- Microseconds since 1970
    expires_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE INDEX session_account_id_idx ON session (account_id);
