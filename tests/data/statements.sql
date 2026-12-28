-- name: loans-of
SELECT loan.id, loan.state, loan.due_on, loan.lent_at, thing.name
FROM loan JOIN thing ON thing.id = loan.thing_id
WHERE may_see(loan.id) AND may_see(thing.id) AND thing.name = :name AND loan.state <> :except
ORDER BY loan.id;

-- name: latest-loan
SELECT max(lent_at) AS latest FROM loan WHERE may_see(loan.id);

-- name: bring-back
UPDATE loan SET state = 'back' WHERE may_see(loan.id) AND id = :loan RETURNING id;

-- name: forget-loans
-- open: loan
DELETE FROM loan WHERE due_on < :before;
