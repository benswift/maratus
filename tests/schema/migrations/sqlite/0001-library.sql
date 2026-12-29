CREATE TABLE author (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CONSTRAINT author_name_check CHECK (name <> ''),
    born_on TEXT CONSTRAINT author_born_on_check CHECK (born_on IS date(born_on))
) STRICT;

CREATE TABLE book (
    id INTEGER PRIMARY KEY,
    author_id INTEGER REFERENCES author (id),
    title TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'draft' CONSTRAINT book_state_check CHECK (state IN ('draft', 'out')),
    mood TEXT CONSTRAINT book_mood_check CHECK (mood IS NULL OR mood IN ('sad', 'merry')),
    pages INTEGER,
    is_lent INTEGER NOT NULL DEFAULT 0 CONSTRAINT book_is_lent_check CHECK (is_lent IN (0, 1)),
    changed_at INTEGER NOT NULL,
    gone TEXT
) STRICT;

CREATE UNIQUE INDEX book_title_author_key ON book (lower(title), author_id);

CREATE TABLE label (
    book_id INTEGER NOT NULL REFERENCES book (id) ON DELETE CASCADE,
    word TEXT NOT NULL,
    weight INTEGER,
    PRIMARY KEY (book_id, word)
) STRICT;
