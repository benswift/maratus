-- Rules that can't be expressed as a CHECK: one for several rows, and one for a change.
CREATE TABLE booking (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    CONSTRAINT booking_overlap EXCLUDE USING gist (daterange(starts_on, ends_on) WITH &&)
);

CREATE FUNCTION keep_bookings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'booking_is_kept';
END;
$$;

CREATE TRIGGER booking_is_kept BEFORE DELETE ON booking
FOR EACH ROW EXECUTE FUNCTION keep_bookings();
