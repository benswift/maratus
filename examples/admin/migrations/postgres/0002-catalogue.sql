-- The content of the site: people, publications, events and talks, and their tags.

CREATE TABLE tag (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    name text NOT NULL CONSTRAINT tag_name_check CHECK (name <> '')
);

CREATE UNIQUE INDEX tag_name_key ON tag (lower(name));

CREATE TABLE person (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    owner_id bigint NOT NULL REFERENCES account (id),
    state text NOT NULL DEFAULT 'draft' CONSTRAINT person_state_check CHECK (state IN ('draft', 'published')),
    name text NOT NULL CONSTRAINT person_name_check CHECK (name <> ''),
    email text,
    job text NOT NULL DEFAULT '',
    joined_on date,
    -- Markdown
    biography text NOT NULL DEFAULT '',
    -- The name of a picture in the folder for uploads: the digest of the file, and the extension
    portrait text,
    changed_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX person_email_key ON person (lower(email));
CREATE INDEX person_owner_id_idx ON person (owner_id);

CREATE TABLE publication (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    owner_id bigint NOT NULL REFERENCES account (id),
    state text NOT NULL DEFAULT 'draft' CONSTRAINT publication_state_check CHECK (state IN ('draft', 'published')),
    title text NOT NULL CONSTRAINT publication_title_check CHECK (title <> ''),
    kind text NOT NULL CONSTRAINT publication_kind_check CHECK (kind IN ('article', 'book', 'chapter', 'conference-paper', 'thesis')),
    year bigint NOT NULL CONSTRAINT publication_year_check CHECK (year BETWEEN 1500 AND 2200),
    venue text NOT NULL DEFAULT '',
    doi text,
    -- Markdown
    abstract text NOT NULL DEFAULT '',
    changed_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX publication_doi_key ON publication (lower(doi));
CREATE INDEX publication_owner_id_idx ON publication (owner_id);

-- The authors of a publication, ordered by position
CREATE TABLE authorship (
    publication_id bigint NOT NULL REFERENCES publication (id) ON DELETE CASCADE,
    person_id bigint NOT NULL REFERENCES person (id),
    position bigint NOT NULL,
    PRIMARY KEY (publication_id, person_id)
);

CREATE INDEX authorship_person_id_idx ON authorship (person_id);

CREATE TABLE event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    owner_id bigint NOT NULL REFERENCES account (id),
    state text NOT NULL DEFAULT 'draft' CONSTRAINT event_state_check CHECK (state IN ('draft', 'published')),
    title text NOT NULL CONSTRAINT event_title_check CHECK (title <> ''),
    place text NOT NULL DEFAULT '',
    starts_on date NOT NULL,
    ends_on date CONSTRAINT event_ends_on_check CHECK (ends_on >= starts_on),
    -- Markdown
    description text NOT NULL DEFAULT '',
    changed_at timestamptz NOT NULL
);

CREATE INDEX event_owner_id_idx ON event (owner_id);

CREATE TABLE talk (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    owner_id bigint NOT NULL REFERENCES account (id),
    state text NOT NULL DEFAULT 'draft' CONSTRAINT talk_state_check CHECK (state IN ('draft', 'published')),
    title text NOT NULL CONSTRAINT talk_title_check CHECK (title <> ''),
    event_id bigint REFERENCES event (id),
    given_on date,
    -- Markdown
    abstract text NOT NULL DEFAULT '',
    changed_at timestamptz NOT NULL
);

CREATE INDEX talk_owner_id_idx ON talk (owner_id);
CREATE INDEX talk_event_id_idx ON talk (event_id);

CREATE TABLE speaker (
    talk_id bigint NOT NULL REFERENCES talk (id) ON DELETE CASCADE,
    person_id bigint NOT NULL REFERENCES person (id),
    position bigint NOT NULL,
    PRIMARY KEY (talk_id, person_id)
);

CREATE INDEX speaker_person_id_idx ON speaker (person_id);

CREATE TABLE publication_tag (
    publication_id bigint NOT NULL REFERENCES publication (id) ON DELETE CASCADE,
    tag_id bigint NOT NULL REFERENCES tag (id) ON DELETE CASCADE,
    PRIMARY KEY (publication_id, tag_id)
);

CREATE INDEX publication_tag_tag_id_idx ON publication_tag (tag_id);

CREATE TABLE talk_tag (
    talk_id bigint NOT NULL REFERENCES talk (id) ON DELETE CASCADE,
    tag_id bigint NOT NULL REFERENCES tag (id) ON DELETE CASCADE,
    PRIMARY KEY (talk_id, tag_id)
);

CREATE INDEX talk_tag_tag_id_idx ON talk_tag (tag_id);
