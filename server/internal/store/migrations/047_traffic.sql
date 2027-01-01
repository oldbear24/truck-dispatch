-- Other trains, planes and boats. They follow from the day, so only what belongs to companies is stored.

-- A place that only one can have at a time, cut into cells of time: a slot of a runway, a quarter of an
-- hour on the track of a terminal, a narrow place on a river. Two trips can never have the same one,
-- whatever the server thinks.
CREATE TABLE line_slot (
    line     text NOT NULL,
    place    text NOT NULL,
    cell     bigint NOT NULL,
    trip_id  bigint NOT NULL REFERENCES carrier_trip ON DELETE CASCADE,
    is_going boolean NOT NULL, -- at the start of the trip, and not at its goal
    PRIMARY KEY (line, place, cell)
);
CREATE INDEX line_slot_trip ON line_slot (trip_id);

-- The time table of a trip in pieces. Another one begins when something has happened. Null for a trip
-- from before, which goes on as it was planned.
ALTER TABLE carrier_trip ADD COLUMN legs jsonb;
