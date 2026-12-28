-- Who has borrowed what, for conditions over two tables and columns of each kind.
CREATE TABLE loan (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    thing_id bigint NOT NULL REFERENCES thing (id) ON DELETE CASCADE,
    state text NOT NULL DEFAULT 'out' CONSTRAINT loan_state_check CHECK (state IN ('out', 'back', 'not found')),
    due_on date,
    lent_at timestamptz NOT NULL
);
