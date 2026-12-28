-- Who is signed in, and until when. The browser has a random token, and this only has its
-- digest, so nobody can sign in with what's in here.
CREATE TABLE session (
    digest text PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE INDEX session_account_id_idx ON session (account_id);
