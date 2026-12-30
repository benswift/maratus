CREATE TABLE dish (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
) STRICT;

-- Everybody has one vote.
CREATE TABLE vote (
    account_id INTEGER PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    dish_id INTEGER NOT NULL REFERENCES dish (id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

CREATE INDEX vote_dish_id_idx ON vote (dish_id);

INSERT INTO dish (name) VALUES ('Soup'), ('Salad'), ('Sandwich');

-- The first account, which adds the others. Its name and its address can change later.
INSERT INTO account (name, email, role) VALUES ('Admin', 'admin@example.org', 'admin');
