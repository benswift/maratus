-- Tables with names that are used for something else in Cinch or maratus/data/table.

CREATE TABLE field (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    flags boolean NOT NULL DEFAULT false
);

CREATE TABLE option (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Values that can't be used as names without a change
    type text NOT NULL CONSTRAINT option_type_check CHECK (type IN ('', '2026', 'case', 'Not yet!')),
    field_id bigint REFERENCES field (id)
);

CREATE TABLE module (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    line_2 text NOT NULL DEFAULT '',
    size bigint NOT NULL GENERATED ALWAYS AS (length(line_2)) STORED
);

CREATE TABLE date (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    date date
);

CREATE TABLE "table" (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    seats bigint NOT NULL
);
