-- Tables with names that Cinch or cinchweb/data/table use for something else.

CREATE TABLE field (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    flags boolean NOT NULL DEFAULT false
);

CREATE TABLE option (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Texts that can't be names as they are
    type text NOT NULL CONSTRAINT option_type_check CHECK (type IN ('', '2026', 'case', 'Not yet!')),
    field_id bigint REFERENCES field (id)
);

CREATE TABLE module (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    line_2 text NOT NULL DEFAULT ''
);

CREATE TABLE date (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    date date
);
