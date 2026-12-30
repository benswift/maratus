-- Rules that can't be expressed as a CHECK: one for several rows, and one for a change.
CREATE TABLE booking (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    starts_on TEXT NOT NULL CONSTRAINT booking_starts_on_check CHECK (starts_on IS date(starts_on)),
    ends_on TEXT NOT NULL CONSTRAINT booking_ends_on_check CHECK (ends_on IS date(ends_on))
) STRICT;

CREATE TRIGGER booking_overlap BEFORE INSERT ON booking
WHEN EXISTS (SELECT 1 FROM booking WHERE starts_on < NEW.ends_on AND NEW.starts_on < ends_on)
BEGIN
    SELECT RAISE(ABORT, 'booking_overlap');
END;

CREATE TRIGGER booking_is_kept BEFORE DELETE ON booking
BEGIN
    SELECT RAISE(ABORT, 'booking_is_kept');
END;
