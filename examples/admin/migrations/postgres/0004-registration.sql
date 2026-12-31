-- The time until which people can register for an event.

ALTER TABLE event ADD COLUMN closes_at timestamptz;
