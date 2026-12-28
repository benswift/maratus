-- Statements of the admin's own, for what its resources don't cover. `cinchweb schema` checks
-- them on both databases. `may_see(talk.id)` stands for the policy of whoever asks.

-- The page of an event has its talks by day, each with its first speaker.
-- name: programme
-- open: speaker
SELECT talk.id, talk.title, talk.given_on, person.name AS speaker
FROM talk
LEFT JOIN speaker AS first ON first.talk_id = talk.id AND first.position = 1
LEFT JOIN person ON person.id = first.person_id AND may_see(person.id)
WHERE talk.event_id = :event AND may_see(talk.id)
ORDER BY talk.given_on, talk.id;

-- Who a token stands for, if it's still good and the account is active.
-- name: signed-in
-- open: session, account
SELECT account.id, account.name, account.role
FROM session JOIN account ON account.id = session.account_id
WHERE session.digest = :digest AND session.expires_at > :now AND account.active;

-- name: begin-session
-- open: session
INSERT INTO session (digest, account_id, expires_at) VALUES (:digest, :account, :ends);

-- name: end-session
-- open: session
DELETE FROM session WHERE digest = :digest;

-- name: forget-sessions
-- open: session
DELETE FROM session WHERE expires_at <= :now;
