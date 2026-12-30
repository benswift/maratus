-- The content of the site: people, publications, events and talks, and their tags.
--
-- Dates are strings such as 2026-03-01. For any other string, the result of `date` is a different
-- string, or NULL.

CREATE TABLE tag (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL CONSTRAINT tag_name_check CHECK (name <> '')
) STRICT;

CREATE UNIQUE INDEX tag_name_key ON tag (lower(name));

CREATE TABLE person (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    owner_id INTEGER NOT NULL REFERENCES account (id),
    state TEXT NOT NULL DEFAULT 'draft' CONSTRAINT person_state_check CHECK (state IN ('draft', 'published')),
    name TEXT NOT NULL CONSTRAINT person_name_check CHECK (name <> ''),
    email TEXT,
    job TEXT NOT NULL DEFAULT '',
    joined_on TEXT CONSTRAINT person_joined_on_check CHECK (joined_on IS date(joined_on)),
    -- Markdown
    biography TEXT NOT NULL DEFAULT '',
    -- The name of a picture in the folder for uploads: the digest of the file, and the extension
    portrait TEXT,
    changed_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX person_email_key ON person (lower(email));
CREATE INDEX person_owner_id_idx ON person (owner_id);

CREATE TABLE publication (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    owner_id INTEGER NOT NULL REFERENCES account (id),
    state TEXT NOT NULL DEFAULT 'draft' CONSTRAINT publication_state_check CHECK (state IN ('draft', 'published')),
    title TEXT NOT NULL CONSTRAINT publication_title_check CHECK (title <> ''),
    kind TEXT NOT NULL CONSTRAINT publication_kind_check CHECK (kind IN ('article', 'book', 'chapter', 'conference-paper', 'thesis')),
    year INTEGER NOT NULL CONSTRAINT publication_year_check CHECK (year BETWEEN 1500 AND 2200),
    venue TEXT NOT NULL DEFAULT '',
    doi TEXT,
    -- Markdown
    abstract TEXT NOT NULL DEFAULT '',
    changed_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX publication_doi_key ON publication (lower(doi));
CREATE INDEX publication_owner_id_idx ON publication (owner_id);

-- The authors of a publication, ordered by position
CREATE TABLE authorship (
    publication_id INTEGER NOT NULL REFERENCES publication (id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES person (id),
    position INTEGER NOT NULL,
    PRIMARY KEY (publication_id, person_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX authorship_person_id_idx ON authorship (person_id);

CREATE TABLE event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    owner_id INTEGER NOT NULL REFERENCES account (id),
    state TEXT NOT NULL DEFAULT 'draft' CONSTRAINT event_state_check CHECK (state IN ('draft', 'published')),
    title TEXT NOT NULL CONSTRAINT event_title_check CHECK (title <> ''),
    place TEXT NOT NULL DEFAULT '',
    starts_on TEXT NOT NULL CONSTRAINT event_starts_on_check CHECK (starts_on IS date(starts_on)),
    ends_on TEXT CONSTRAINT event_ends_on_check CHECK (ends_on IS date(ends_on) AND (ends_on IS NULL OR ends_on >= starts_on)),
    -- Markdown
    description TEXT NOT NULL DEFAULT '',
    changed_at INTEGER NOT NULL
) STRICT;

CREATE INDEX event_owner_id_idx ON event (owner_id);

CREATE TABLE talk (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    owner_id INTEGER NOT NULL REFERENCES account (id),
    state TEXT NOT NULL DEFAULT 'draft' CONSTRAINT talk_state_check CHECK (state IN ('draft', 'published')),
    title TEXT NOT NULL CONSTRAINT talk_title_check CHECK (title <> ''),
    event_id INTEGER REFERENCES event (id),
    given_on TEXT CONSTRAINT talk_given_on_check CHECK (given_on IS date(given_on)),
    -- Markdown
    abstract TEXT NOT NULL DEFAULT '',
    changed_at INTEGER NOT NULL
) STRICT;

CREATE INDEX talk_owner_id_idx ON talk (owner_id);
CREATE INDEX talk_event_id_idx ON talk (event_id);

CREATE TABLE speaker (
    talk_id INTEGER NOT NULL REFERENCES talk (id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES person (id),
    position INTEGER NOT NULL,
    PRIMARY KEY (talk_id, person_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX speaker_person_id_idx ON speaker (person_id);

CREATE TABLE publication_tag (
    publication_id INTEGER NOT NULL REFERENCES publication (id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tag (id) ON DELETE CASCADE,
    PRIMARY KEY (publication_id, tag_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX publication_tag_tag_id_idx ON publication_tag (tag_id);

CREATE TABLE talk_tag (
    talk_id INTEGER NOT NULL REFERENCES talk (id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tag (id) ON DELETE CASCADE,
    PRIMARY KEY (talk_id, tag_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX talk_tag_tag_id_idx ON talk_tag (tag_id);
