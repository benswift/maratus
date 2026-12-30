-- Research projects and their members, ordered by position.

CREATE TABLE project (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    owner_id INTEGER NOT NULL REFERENCES account (id),
    state TEXT NOT NULL DEFAULT 'draft' CONSTRAINT project_state_check CHECK (state IN ('draft', 'published')),
    title TEXT NOT NULL CONSTRAINT project_title_check CHECK (title <> ''),
    starts_on TEXT NOT NULL CONSTRAINT project_starts_on_check CHECK (starts_on IS date(starts_on)),
    ends_on TEXT CONSTRAINT project_ends_on_check CHECK (ends_on IS date(ends_on) AND (ends_on IS NULL OR ends_on >= starts_on)),
    -- Markdown
    summary TEXT NOT NULL DEFAULT '',
    changed_at INTEGER NOT NULL
) STRICT;

CREATE INDEX project_owner_id_idx ON project (owner_id);

CREATE TABLE member (
    project_id INTEGER NOT NULL REFERENCES project (id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES person (id),
    position INTEGER NOT NULL,
    PRIMARY KEY (project_id, person_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX member_person_id_idx ON member (person_id);
