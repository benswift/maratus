-- `cinchweb schema` runs these on both databases, and gives each one a type.

-- name: all-choices
-- open: choice
SELECT id, name, votes FROM choice ORDER BY id;

-- name: vote-for
-- open: choice
UPDATE choice SET votes = votes + 1 WHERE id = :choice;
