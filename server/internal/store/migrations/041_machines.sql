-- The machine of a train, a plane or a boat: what is in its tank, how its parts wear, and who looks after
-- them.
ALTER TABLE carrier
    ADD COLUMN meters            bigint, -- that it has gone. Null for one from before, until the server has worked it out.
    ADD COLUMN worn_meters       bigint NOT NULL DEFAULT 0, -- the same, and more for a hard day
    ADD COLUMN worn_meter_tonnes bigint NOT NULL DEFAULT 0,
    ADD COLUMN checked_meters    bigint NOT NULL DEFAULT 0, -- at the last check
    ADD COLUMN washed_meters     bigint NOT NULL DEFAULT 0,
    ADD COLUMN tank              int CHECK (tank >= 0), -- in the unit of its line. Null without one.
    ADD COLUMN care              text NOT NULL DEFAULT 'rules' CHECK (care IN ('rules', 'self')),
    ADD COLUMN care_below        int NOT NULL DEFAULT 35 CHECK (care_below BETWEEN 1 AND 99),
    ADD COLUMN care_up_to        bigint NOT NULL DEFAULT 900000 CHECK (care_up_to >= 0);

ALTER TABLE carrier_trip
    ADD COLUMN needs       int, -- energy for the way, as planned. Null for one from before.
    ADD COLUMN bought      int NOT NULL DEFAULT 0 CHECK (bought >= 0), -- into the tank
    ADD COLUMN energy_cost bigint NOT NULL DEFAULT 0 CHECK (energy_cost >= 0), -- a part of the cost
    ADD COLUMN part        text, -- that fails. Nobody may learn of it before asked_at is there.
    ADD COLUMN is_worn     boolean NOT NULL DEFAULT false; -- it was worn already, so everything about it costs more

-- The service book. The condition of a part follows from its last line here, and from what the carrier has
-- gone through since then. Without a line, it is still the one from the factory.
CREATE TABLE carrier_work (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    carrier_id        bigint NOT NULL REFERENCES carrier,
    at                timestamptz NOT NULL,
    what              text NOT NULL, -- a part, check or wash
    was               double precision,
    becomes           double precision,
    is_cheap          boolean NOT NULL DEFAULT false,
    price             bigint NOT NULL CHECK (price >= 0),
    stop              text, -- null on the way
    done_by           text NOT NULL CHECK (done_by IN ('you', 'rule', 'emergency')),
    worn_meters       bigint NOT NULL, -- of the carrier then
    worn_meter_tonnes bigint NOT NULL,
    CHECK (num_nulls(was, becomes) <> 1)
);
CREATE INDEX carrier_work_part ON carrier_work (carrier_id, what, id);
