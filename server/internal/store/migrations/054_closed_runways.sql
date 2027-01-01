-- Sometimes nobody can use a runway: it is being repaired or cleared of snow, or a plane stands on it that cannot move
-- any more. The server knows that before the players, so nobody may learn of a row before known_at.
CREATE TABLE runway_closure (
    stop      text NOT NULL, -- the airport
    runway    text NOT NULL, -- its id in the list of the ways on the ground
    kind      text NOT NULL,
    known_at  timestamptz NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at   timestamptz NOT NULL,
    PRIMARY KEY (stop, starts_at),
    CHECK (known_at <= starts_at AND starts_at < ends_at)
);
CREATE INDEX runway_closure_ends ON runway_closure (ends_at);

-- Where a plane lands if it cannot land at its goal. Null is the airport beside the line, which was the only one before.
ALTER TABLE carrier_trip ADD COLUMN elsewhere text;
