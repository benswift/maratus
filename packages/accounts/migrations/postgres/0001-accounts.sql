-- The tables for accounts and for signing in.
--
-- The columns id, name, email and active of account are required. Don't change the other tables.

CREATE TABLE account (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Incremented in every change, and compared with the version that the person has seen, so that
    -- concurrent edits are detected.
    version bigint NOT NULL DEFAULT 1,
    name text NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    -- With the collation "C", only the letters A to Z are changed by lower(). In other collations,
    -- another letter can be converted to one of these, so that two different addresses would be
    -- treated as the same.
    email text COLLATE "C" NOT NULL CONSTRAINT account_email_check CHECK (email LIKE '%_@_%'),
    role text NOT NULL DEFAULT 'member' CONSTRAINT account_role_check CHECK (role IN ('member', 'admin')),
    active boolean NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX account_email_key ON account (lower(email));

-- The tokens of sessions, recent sign-ins, links, passkey challenges and password attempts. The
-- random token is only stored in the browser, and the SHA-256 digest of it in this table, so a copy
-- of the database contains no valid token.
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

-- The sessions and links of an account are deleted when it's deactivated. When the email address is
-- changed, only the links are deleted, because the old address could belong to somebody else.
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
    -- The signature counter at the last use of the passkey, or 0 if there is no counter
    signatures bigint NOT NULL,
    -- The AAGUID of the device or password manager with the passkey
    provider text NOT NULL,
    added_at timestamptz NOT NULL,
    used_at timestamptz
);

CREATE INDEX account_passkey_account_id_idx ON account_passkey (account_id);

CREATE TABLE account_password (
    account_id bigint PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    -- The Argon2id hash, including the salt and the parameters
    hash text NOT NULL,
    -- The number of wrong attempts since the last right one, and the earliest time for the next
    failures bigint NOT NULL DEFAULT 0,
    next_at timestamptz NOT NULL DEFAULT 'epoch'
);

-- The atproto accounts with which people sign in, such as those of Bluesky.
CREATE TABLE account_atproto (
    -- The permanent ID of the atproto account
    did text PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    -- The handle at the last use. It can change, and then belong to somebody else.
    name text NOT NULL,
    added_at timestamptz NOT NULL,
    used_at timestamptz
);

CREATE INDEX account_atproto_account_id_idx ON account_atproto (account_id);

-- Unfinished attempts to sign in with an atproto account. They're deleted after ten minutes.
CREATE TABLE account_attempt (
    -- The SHA-256 digest of a random token that is only stored in the browser
    digest text PRIMARY KEY,
    step text NOT NULL CONSTRAINT account_attempt_step_check CHECK (step IN ('asking', 'away', 'checking', 'proved', 'failed')),
    -- The account to which the atproto account will be added, or NULL for signing in
    account_id bigint REFERENCES account (id) ON DELETE CASCADE,
    -- Everything else that is required for the next step, as JSON
    details text NOT NULL,
    ends_at timestamptz NOT NULL
);

CREATE INDEX account_attempt_account_id_idx ON account_attempt (account_id);
CREATE INDEX account_attempt_ends_at_idx ON account_attempt (ends_at);
