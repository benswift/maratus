-- The generated module src/schema.cinch has the types of these statements.

-- name: all-choices
-- open: choice
SELECT id, name, votes FROM choice ORDER BY id;

-- name: vote-for
-- open: choice
UPDATE choice SET votes = votes + 1 WHERE id = :choice;
