-- Who can sign in, and the people that the site presents.

CREATE TABLE account (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CONSTRAINT account_name_check CHECK (name <> ''),
    role text NOT NULL CONSTRAINT account_role_check CHECK (role IN ('viewer', 'editor', 'admin')),
    active boolean NOT NULL DEFAULT true
);

CREATE TABLE person (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Goes up with each change. A write names the version that it saw.
    version bigint NOT NULL DEFAULT 1,
    owner_id bigint NOT NULL REFERENCES account (id),
    state text NOT NULL DEFAULT 'draft'
        CONSTRAINT person_state_check CHECK (state IN ('draft', 'published')),
    name text NOT NULL CONSTRAINT person_name_check CHECK (name <> ''),
    email text,
    job text NOT NULL DEFAULT '',
    joined_on date,
    -- Markdown
    biography text NOT NULL DEFAULT '',
    changed_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX person_email_key ON person (lower(email));
CREATE INDEX person_owner_id_idx ON person (owner_id);
