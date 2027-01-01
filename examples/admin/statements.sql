-- Additional statements of the admin, for everything that isn't possible with the resources. They're
-- checked on both databases with `maratus schema`. `may_see(talk.id)` is replaced by the policy for
-- the person who is signed in.

-- The talks in the programme of an event by day, with a row for each speaker of a talk
-- name: programme
-- open: speaker
SELECT talk.id, talk.version, talk.title, talk.given_on, talk.state, person.id AS speaker_id, person.name AS speaker
FROM talk
LEFT JOIN speaker ON speaker.talk_id = talk.id
LEFT JOIN person ON person.id = speaker.person_id AND may_see(person.id)
WHERE talk.event_id = :event AND may_see(talk.id)
ORDER BY talk.given_on NULLS LAST, talk.id, speaker.position;

-- The account with this ID, if it's active
-- name: actor
-- open: account
SELECT id, name, role FROM account WHERE id = :id AND active;

-- The accounts on the page for signing in. This is only for the demonstration.
-- name: can-sign-in
-- open: account
SELECT id, name, role FROM account WHERE active ORDER BY name, id LIMIT 50;

-- Calculated fields, which are used like columns in src/admin/resources.cinch

-- The year of the last publication
-- name: person.last-published
-- open: authorship
SELECT max(publication.year)
FROM authorship JOIN publication ON publication.id = authorship.publication_id
WHERE authorship.person_id = person.id AND may_see(publication.id);

-- name: event.first-talk
SELECT talk.id FROM talk
WHERE talk.event_id = event.id AND may_see(talk.id)
ORDER BY talk.given_on NULLS LAST, talk.id LIMIT 1;

-- Whether it has started, and hasn't ended yet
-- name: project.is-running
SELECT project.starts_on <= :today AND coalesce(project.ends_on >= :today, TRUE);
