-- Own planes, on top of 037. As there, all of this stays empty without OWN_LINES.

LOCK TABLE place;

-- The two airports. Only a server that has planes writes them, see openLines. No cargo suits them, so
-- no market knows them.
ALTER TABLE place
    DROP CONSTRAINT place_kind_check,
    ADD CONSTRAINT place_kind_check CHECK (kind IN ('port', 'rail', 'industrial', 'warehouse', 'market', 'town', 'customer', 'special', 'airport'));

ALTER TABLE carrier ADD COLUMN busy_until timestamptz; -- somebody repairs it

ALTER TABLE carrier_trip
    ADD COLUMN ends_at    text, -- the stop where it lands. Null for the goal.
    ADD COLUMN why        text, -- it has ended elsewhere, or never left
    ADD COLUMN fuel_kg    int CHECK (fuel_kg > 0),
    ADD COLUMN wait_ms    bigint NOT NULL DEFAULT 0 CHECK (wait_ms >= 0), -- real time that it can circle over the goal with that
    ADD COLUMN near_at    timestamptz, -- when it has come to the goal and seen the weather there
    ADD COLUMN hold_kind  text, -- that weather, if nobody can land
    ADD COLUMN clears_at  timestamptz, -- when that ends. Nobody may learn of it before.
    ADD COLUMN is_clear   boolean NOT NULL DEFAULT false, -- it has ended in time
    ADD CHECK (num_nulls(hold_kind, clears_at) <> 1);

ALTER TABLE line_load ADD COLUMN stop text; -- in the store of an airport beside the line. Null for the usual one.
