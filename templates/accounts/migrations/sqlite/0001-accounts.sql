-- Who can sign in, and how.
--
-- Maratus needs the columns id, name, email and active of account, and the other tables as they
-- are here. The constraints have the names that PostgreSQL would give them, so that a program gets
-- the same name from both databases. Times are microseconds since 1970.

CREATE TABLE account (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Goes up with each change. A change names the version that somebody saw.
    version INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    email TEXT NOT NULL CONSTRAINT account_email_check CHECK (email LIKE '%_@_%'),
    role TEXT NOT NULL DEFAULT 'member' CONSTRAINT account_role_check CHECK (role IN ('member', 'admin')),
    active INTEGER NOT NULL DEFAULT 1 CONSTRAINT account_active_check CHECK (active IN (0, 1))
) STRICT;

CREATE UNIQUE INDEX account_email_key ON account (lower(email));

-- Sessions, proofs that somebody has just signed in, links for signing in, challenges for
-- passkeys, and tries with a password. The browser has a random token, and this only has its
-- digest, so nobody can sign in with what's in here.
CREATE TABLE account_token (
    digest TEXT PRIMARY KEY,
    kind TEXT NOT NULL CONSTRAINT account_token_kind_check CHECK (kind IN ('session', 'recent', 'link', 'challenge', 'try')),
    -- Challenges and tries have none.
    account_id INTEGER REFERENCES account (id) ON DELETE CASCADE,
    ends_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE INDEX account_token_account_id_idx ON account_token (account_id);
CREATE INDEX account_token_ends_at_idx ON account_token (ends_at);
CREATE INDEX account_token_kind_ends_at_idx ON account_token (kind, ends_at);

-- An account that's switched off is signed out for good. Its links stop working then, and also
-- when it gets another address, because the old one could be somebody else's.
CREATE TRIGGER account_token_outdated AFTER UPDATE OF active, email ON account
BEGIN
    DELETE FROM account_token
    WHERE account_id = NEW.id AND (NOT NEW.active OR (kind = 'link' AND NEW.email <> OLD.email));
END;

-- The public halves of passkeys. What's text without a meaning is in Base64url.
CREATE TABLE account_passkey (
    id TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    -- What stands for the account in the passkey. It's random, so it says nothing about them.
    user_handle TEXT NOT NULL,
    public_key TEXT NOT NULL,
    -- How many signatures it had made when it was last used, if it counts them
    signatures INTEGER NOT NULL,
    -- The kind of device or program that keeps it, by its AAGUID
    provider TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    used_at INTEGER
) STRICT, WITHOUT ROWID;

CREATE INDEX account_passkey_account_id_idx ON account_passkey (account_id);

CREATE TABLE account_password (
    account_id INTEGER PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    -- With its salt and the parameters of Argon2id
    hash TEXT NOT NULL,
    -- Wrong tries since the last right one, and from when on another counts
    failures INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL DEFAULT 0
) STRICT, WITHOUT ROWID;
