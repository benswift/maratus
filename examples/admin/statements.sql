-- Statements of the admin's own, for what its resources don't cover. `cinchweb schema` checks
-- them on both databases. `may_see(talk.id)` stands for the policy of whoever asks.

-- The programme of an event has its talks by day, with a row for each speaker of a talk.
-- name: programme
-- open: speaker
SELECT talk.id, talk.version, talk.title, talk.given_on, talk.state, person.id AS speaker_id, person.name AS speaker
FROM talk
LEFT JOIN speaker ON speaker.talk_id = talk.id
LEFT JOIN person ON person.id = speaker.person_id AND may_see(person.id)
WHERE talk.event_id = :event AND may_see(talk.id)
ORDER BY talk.given_on NULLS LAST, talk.id, speaker.position;

-- The account of a session token, if the session hasn't expired and the account is active.
-- name: signed-in
-- open: session, account
SELECT account.id, account.name, account.role
FROM session JOIN account ON account.id = session.account_id
WHERE session.digest = :digest AND session.expires_at > :now AND account.active;

-- The accounts on the page for signing in. This is only for the demonstration.
-- name: can-sign-in
-- open: account
SELECT id, name, role FROM account WHERE active ORDER BY name, id LIMIT 50;

-- name: begin-session
-- open: session
INSERT INTO session (digest, account_id, expires_at) VALUES (:digest, :account, :ends);

-- name: end-session
-- open: session
DELETE FROM session WHERE digest = :digest;

-- The accounts whose sessions have expired, to tell their open pages
-- name: ended-sessions
-- open: session
SELECT DISTINCT account_id FROM session WHERE expires_at <= :now;

-- name: forget-sessions
-- open: session
DELETE FROM session WHERE expires_at <= :now;
