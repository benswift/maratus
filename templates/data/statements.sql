-- The types of these statements are in the generated module src/schema.cinch.

-- name: all-choices
-- open: choice
SELECT id, name, votes FROM choice ORDER BY id;

-- name: vote-for
-- open: choice
UPDATE choice SET votes = votes + 1 WHERE id = :choice;
