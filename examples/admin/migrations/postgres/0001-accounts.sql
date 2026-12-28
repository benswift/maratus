-- Who can sign in, and who is signed in.

CREATE TABLE account (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Goes up with each change, here and in the other tables. A change names the version that
    -- somebody saw.
    version bigint NOT NULL DEFAULT 1,
    name text NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    role text NOT NULL CONSTRAINT account_role_check CHECK (role IN ('viewer', 'editor', 'admin')),
    active boolean NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX account_name_key ON account (name);

-- The browser has a random token, and this only has its digest, so nobody can sign in with
-- what's in here.
CREATE TABLE session (
    digest text PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE INDEX session_account_id_idx ON session (account_id);
