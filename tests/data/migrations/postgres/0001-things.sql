CREATE TABLE thing (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CONSTRAINT thing_name_check CHECK (name <> ''),
    email text,
    code text UNIQUE,
    flag boolean NOT NULL DEFAULT false,
    parent_id bigint REFERENCES thing (id)
);

CREATE UNIQUE INDEX thing_email_key ON thing (lower(email));

CREATE TABLE pair (
    one bigint,
    two bigint,
    PRIMARY KEY (one, two)
);
