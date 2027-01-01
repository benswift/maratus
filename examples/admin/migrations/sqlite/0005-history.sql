-- The history: who performed which action on a row of another table, and when. The entries are added
-- in the transaction of the action.

CREATE TABLE history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    -- The name of the resource, and the ID of the row, which may have been deleted since
    resource TEXT NOT NULL,
    row_id INTEGER NOT NULL,
    -- The title of the row at that time
    title TEXT NOT NULL,
    action TEXT NOT NULL,
    -- The values before and after the action, as JSON
    changes TEXT NOT NULL,
    account_id INTEGER REFERENCES account (id) ON DELETE SET NULL,
    changed_at INTEGER NOT NULL
) STRICT;

CREATE INDEX history_resource_row_id_idx ON history (resource, row_id);
CREATE INDEX history_account_id_idx ON history (account_id);
CREATE INDEX history_changed_at_idx ON history (changed_at);
