-- The tables for accounts and for signing in.
--
-- Maratus needs the columns id, name, email and active of account, and the other tables unchanged.
-- The constraints have the names that PostgreSQL would generate, so that failures contain the same
-- names on both databases. Times are in microseconds since 1970.

CREATE TABLE account (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Every change increments it, which is how concurrent edits are detected.
    version INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    email TEXT NOT NULL CONSTRAINT account_email_check CHECK (email LIKE '%_@_%'),
    role TEXT NOT NULL DEFAULT 'member' CONSTRAINT account_role_check CHECK (role IN ('member', 'admin')),
    active INTEGER NOT NULL DEFAULT 1 CONSTRAINT account_active_check CHECK (active IN (0, 1))
) STRICT;

CREATE UNIQUE INDEX account_email_key ON account (lower(email));

-- The tokens of sessions, recent sign-ins, links, passkey challenges and password attempts. The
-- browser has the random token, and this table only contains its SHA-256 digest, so a copy of the
-- database contains no token that works.
CREATE TABLE account_token (
    digest TEXT PRIMARY KEY,
    kind TEXT NOT NULL CONSTRAINT account_token_kind_check CHECK (kind IN ('session', 'recent', 'link', 'challenge', 'try')),
    -- NULL for challenges and attempts
    account_id INTEGER REFERENCES account (id) ON DELETE CASCADE,
    ends_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE INDEX account_token_account_id_idx ON account_token (account_id);
CREATE INDEX account_token_ends_at_idx ON account_token (ends_at);
CREATE INDEX account_token_kind_ends_at_idx ON account_token (kind, ends_at);

-- Deactivating an account ends its sessions and links. Changing its email address ends its links,
-- because the old address could belong to somebody else.
CREATE TRIGGER account_token_outdated AFTER UPDATE OF active, email ON account
BEGIN
    DELETE FROM account_token
    WHERE account_id = NEW.id AND (NOT NEW.active OR (kind = 'link' AND NEW.email <> OLD.email));
END;

-- The public keys of passkeys. Binary values are encoded as Base64url.
CREATE TABLE account_passkey (
    id TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    -- The ID of the account in the passkey. It's random, and contains no personal data.
    user_handle TEXT NOT NULL,
    public_key TEXT NOT NULL,
    -- The signature counter when the passkey was last used, or 0 if it doesn't count
    signatures INTEGER NOT NULL,
    -- The AAGUID of the device or password manager that stores the passkey
    provider TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    used_at INTEGER
) STRICT, WITHOUT ROWID;

CREATE INDEX account_passkey_account_id_idx ON account_passkey (account_id);

CREATE TABLE account_password (
    account_id INTEGER PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    -- The Argon2id hash with its salt and parameters
    hash TEXT NOT NULL,
    -- The number of wrong attempts since the last right one, and the earliest time for the next
    failures INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL DEFAULT 0
) STRICT, WITHOUT ROWID;
