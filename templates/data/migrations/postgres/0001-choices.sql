CREATE TABLE choice (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE,
    votes bigint NOT NULL DEFAULT 0
);

INSERT INTO choice (name) VALUES ('Soup'), ('Salad'), ('Sandwich');
