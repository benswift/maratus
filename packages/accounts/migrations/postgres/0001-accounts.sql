-- Who can sign in, and how.
--
-- Maratus needs the columns id, name, email and active of account, and the other tables as they
-- are here.

CREATE TABLE account (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Goes up with each change. A change names the version that somebody saw.
    version bigint NOT NULL DEFAULT 1,
    name text NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    -- With "C", only the letters A to Z count as the same in lower case. Some other letters become
    -- one of those too, and then somebody else's address would be this one.
    email text COLLATE "C" NOT NULL CONSTRAINT account_email_check CHECK (email LIKE '%_@_%'),
    role text NOT NULL DEFAULT 'member' CONSTRAINT account_role_check CHECK (role IN ('member', 'admin')),
    active boolean NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX account_email_key ON account (lower(email));

-- Sessions, proofs that somebody has just signed in, links for signing in, challenges for
-- passkeys, and tries with a password. The browser has a random token, and this only has its
-- digest, so nobody can sign in with what's in here.
CREATE TABLE account_token (
    digest text PRIMARY KEY,
    kind text NOT NULL CONSTRAINT account_token_kind_check CHECK (kind IN ('session', 'recent', 'link', 'challenge', 'try')),
    -- Challenges and tries have none.
    account_id bigint REFERENCES account (id) ON DELETE CASCADE,
    ends_at timestamptz NOT NULL
);

CREATE INDEX account_token_account_id_idx ON account_token (account_id);
CREATE INDEX account_token_ends_at_idx ON account_token (ends_at);
CREATE INDEX account_token_kind_ends_at_idx ON account_token (kind, ends_at);

-- An account that's switched off is signed out for good. Its links stop working then, and also
-- when it gets another address, because the old one could be somebody else's.
CREATE FUNCTION account_token_outdated() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM account_token
    WHERE account_id = NEW.id AND (NOT NEW.active OR (kind = 'link' AND NEW.email <> OLD.email));
    RETURN NULL;
END
$$;

CREATE TRIGGER account_token_outdated AFTER UPDATE OF active, email ON account
FOR EACH ROW EXECUTE FUNCTION account_token_outdated();

-- The public halves of passkeys. What's text without a meaning is in Base64url.
CREATE TABLE account_passkey (
    id text PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    -- What stands for the account in the passkey. It's random, so it says nothing about them.
    user_handle text NOT NULL,
    public_key text NOT NULL,
    -- How many signatures it had made when it was last used, if it counts them
    signatures bigint NOT NULL,
    -- The kind of device or program that keeps it, by its AAGUID
    provider text NOT NULL,
    added_at timestamptz NOT NULL,
    used_at timestamptz
);

CREATE INDEX account_passkey_account_id_idx ON account_passkey (account_id);

CREATE TABLE account_password (
    account_id bigint PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    -- With its salt and the parameters of Argon2id
    hash text NOT NULL,
    -- Wrong tries since the last right one, and from when on another counts
    failures bigint NOT NULL DEFAULT 0,
    next_at timestamptz NOT NULL DEFAULT 'epoch'
);
