-- What the buildings at the stops do for the own trains, planes and boats.
LOCK TABLE company, carrier, carrier_trip, line_order;

-- The levels of the own cranes with which a trip was planned. It keeps them, whatever happens to the cranes.
ALTER TABLE carrier_trip
    ADD COLUMN crane_from int NOT NULL DEFAULT 0 CHECK (crane_from BETWEEN 0 AND 3),
    ADD COLUMN crane_to   int NOT NULL DEFAULT 0 CHECK (crane_to BETWEEN 0 AND 3);

-- It stands in the own works until busy_until.
ALTER TABLE carrier ADD COLUMN in_works boolean NOT NULL DEFAULT false;

-- The energy store: what is in it, and what has been ordered. A value is cents for 100 units, times units. It is what
-- a trip pays that takes from it, so nobody has paid for it yet.
ALTER TABLE line_land
    ADD COLUMN tank          bigint NOT NULL DEFAULT 0 CHECK (tank >= 0), -- kWh, kg or litres, as the line has it
    ADD COLUMN tank_value    bigint NOT NULL DEFAULT 0 CHECK (tank_value >= 0),
    ADD COLUMN ordered       bigint CHECK (ordered > 0), -- all three are null without an order
    ADD COLUMN ordered_value bigint CHECK (ordered_value >= 0),
    ADD COLUMN comes_at      timestamptz,
    ADD CHECK (num_nulls(ordered, ordered_value, comes_at) IN (0, 3));
-- What a trip has taken from there. It goes back if somebody cancels the trip.
ALTER TABLE carrier_trip
    ADD COLUMN own_energy bigint NOT NULL DEFAULT 0 CHECK (own_energy >= 0),
    ADD COLUMN own_value  bigint NOT NULL DEFAULT 0 CHECK (own_value >= 0);

-- An order of the customers of an own goods shed. Nobody else may know about it.
ALTER TABLE line_order ADD COLUMN own_for bigint REFERENCES company;
CREATE INDEX line_order_own ON line_order (own_for, line, from_stop) WHERE own_for IS NOT NULL AND state = 'open';
-- When the customers of the sheds on some land come again. Null without a shed.
ALTER TABLE line_land ADD COLUMN orders_at timestamptz;

-- How much less the hired trucks at an own office have cost, each time when somebody has paid for some.
CREATE TABLE line_saving (
    land_id bigint NOT NULL REFERENCES line_land,
    at      timestamptz NOT NULL,
    amount  bigint NOT NULL CHECK (amount > 0) -- cents
);
CREATE INDEX line_saving_land ON line_saving (land_id, at);
