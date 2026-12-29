CREATE TABLE author (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CONSTRAINT author_name_check CHECK (name <> ''),
    born_on date
);

CREATE TABLE book (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id bigint REFERENCES author (id),
    title text NOT NULL,
    state text NOT NULL DEFAULT 'draft' CONSTRAINT book_state_check CHECK (state IN ('draft', 'out')),
    mood text CONSTRAINT book_mood_check CHECK (mood IS NULL OR mood IN ('sad', 'merry')),
    pages bigint,
    is_lent boolean NOT NULL DEFAULT false,
    changed_at timestamptz NOT NULL,
    gone text
);

CREATE UNIQUE INDEX book_title_author_key ON book (lower(title), author_id);

CREATE TABLE label (
    book_id bigint NOT NULL REFERENCES book (id) ON DELETE CASCADE,
    word text NOT NULL,
    weight bigint,
    PRIMARY KEY (book_id, word)
);
