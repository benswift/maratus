CREATE TABLE choice (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    votes INTEGER NOT NULL DEFAULT 0
) STRICT;

INSERT INTO choice (name) VALUES ('Soup'), ('Salad'), ('Sandwich');
