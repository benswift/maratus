-- The tables for accounts and for signing in.
--
-- Maratus needs the columns id, name, email and active of account, and the other tables unchanged.

CREATE TABLE account (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Every change increments it, which is how concurrent edits are detected.
    version bigint NOT NULL DEFAULT 1,
    name text NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    -- With the collation "C", lower() only changes the letters A to Z. In other collations it can
    -- turn another letter into one of these, so two different addresses would count as the same.
    email text COLLATE "C" NOT NULL CONSTRAINT account_email_check CHECK (email LIKE '%_@_%'),
    role text NOT NULL DEFAULT 'member' CONSTRAINT account_role_check CHECK (role IN ('member', 'admin')),
    active boolean NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX account_email_key ON account (lower(email));

-- The tokens of sessions, recent sign-ins, links, passkey challenges and password attempts. The
-- browser has the random token, and this table only contains its SHA-256 digest, so a copy of the
-- database contains no token that works.
CREATE TABLE account_token (
    digest text PRIMARY KEY,
    kind text NOT NULL CONSTRAINT account_token_kind_check CHECK (kind IN ('session', 'recent', 'link', 'challenge', 'try')),
    -- NULL for challenges and attempts
    account_id bigint REFERENCES account (id) ON DELETE CASCADE,
    ends_at timestamptz NOT NULL
);

CREATE INDEX account_token_account_id_idx ON account_token (account_id);
CREATE INDEX account_token_ends_at_idx ON account_token (ends_at);
CREATE INDEX account_token_kind_ends_at_idx ON account_token (kind, ends_at);

-- Deactivating an account ends its sessions and links. Changing its email address ends its links,
-- because the old address could belong to somebody else.
CREATE FUNCTION account_token_outdated() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM account_token
    WHERE account_id = NEW.id AND (NOT NEW.active OR (kind = 'link' AND NEW.email <> OLD.email));
    RETURN NULL;
END
$$;

CREATE TRIGGER account_token_outdated AFTER UPDATE OF active, email ON account
FOR EACH ROW EXECUTE FUNCTION account_token_outdated();

-- The public keys of passkeys. Binary values are encoded as Base64url.
CREATE TABLE account_passkey (
    id text PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    -- The ID of the account in the passkey. It's random, and contains no personal data.
    user_handle text NOT NULL,
    public_key text NOT NULL,
    -- The signature counter when the passkey was last used, or 0 if it doesn't count
    signatures bigint NOT NULL,
    -- The AAGUID of the device or password manager that stores the passkey
    provider text NOT NULL,
    added_at timestamptz NOT NULL,
    used_at timestamptz
);

CREATE INDEX account_passkey_account_id_idx ON account_passkey (account_id);

CREATE TABLE account_password (
    account_id bigint PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    -- The Argon2id hash with its salt and parameters
    hash text NOT NULL,
    -- The number of wrong attempts since the last right one, and the earliest time for the next
    failures bigint NOT NULL DEFAULT 0,
    next_at timestamptz NOT NULL DEFAULT 'epoch'
);
