-- The history: who performed which action on a row of another table, and when. The entries are added
-- in the transaction of the action.

CREATE TABLE history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    -- The name of the resource, and the ID of the row, which may have been deleted since
    resource text NOT NULL,
    row_id bigint NOT NULL,
    -- The title of the row at that time
    title text NOT NULL,
    action text NOT NULL,
    -- The values before and after the action, as JSON
    changes text NOT NULL,
    account_id bigint REFERENCES account (id) ON DELETE SET NULL,
    changed_at timestamptz NOT NULL
);

CREATE INDEX history_resource_row_id_idx ON history (resource, row_id);
CREATE INDEX history_account_id_idx ON history (account_id);
CREATE INDEX history_changed_at_idx ON history (changed_at);
