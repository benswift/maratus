-- The loans of things, for conditions on two tables and columns of each type.
CREATE TABLE loan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thing_id INTEGER NOT NULL REFERENCES thing (id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'out' CONSTRAINT loan_state_check CHECK (state IN ('out', 'back', 'not found')),
    due_on TEXT CONSTRAINT loan_due_on_check CHECK (due_on IS date(due_on)),
    lent_at INTEGER NOT NULL
) STRICT;
