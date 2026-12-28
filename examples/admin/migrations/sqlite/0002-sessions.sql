-- Who is signed in, and until when. The browser has a random token, and this only has its
-- digest, so nobody can sign in with what's in here.
CREATE TABLE session (
    digest TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    -- Microseconds since 1970
    expires_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE INDEX session_account_id_idx ON session (account_id);
