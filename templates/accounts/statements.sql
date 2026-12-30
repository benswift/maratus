-- The types of these statements are in the generated module src/schema.cinch.

-- The person with this account, if it's active.
-- name: member
-- open: account
SELECT id, name, role FROM account WHERE id = :id AND active;

-- name: all-dishes
-- open: dish, vote
SELECT id, name, (SELECT count(*) FROM vote WHERE dish_id = dish.id) AS votes,
    EXISTS (SELECT 1 FROM vote WHERE dish_id = dish.id AND account_id = :me) AS is_mine
FROM dish ORDER BY id;

-- name: vote-for
-- open: vote
INSERT INTO vote (account_id, dish_id) VALUES (:me, :dish)
ON CONFLICT (account_id) DO UPDATE SET dish_id = excluded.dish_id;
