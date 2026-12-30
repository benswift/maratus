-- Research projects and their members, ordered by position.

CREATE TABLE project (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    owner_id bigint NOT NULL REFERENCES account (id),
    state text NOT NULL DEFAULT 'draft' CONSTRAINT project_state_check CHECK (state IN ('draft', 'published')),
    title text NOT NULL CONSTRAINT project_title_check CHECK (title <> ''),
    starts_on date NOT NULL,
    ends_on date CONSTRAINT project_ends_on_check CHECK (ends_on >= starts_on),
    -- Markdown
    summary text NOT NULL DEFAULT '',
    changed_at timestamptz NOT NULL
);

CREATE INDEX project_owner_id_idx ON project (owner_id);

CREATE TABLE member (
    project_id bigint NOT NULL REFERENCES project (id) ON DELETE CASCADE,
    person_id bigint NOT NULL REFERENCES person (id),
    position bigint NOT NULL,
    PRIMARY KEY (project_id, person_id)
);

CREATE INDEX member_person_id_idx ON member (person_id);
