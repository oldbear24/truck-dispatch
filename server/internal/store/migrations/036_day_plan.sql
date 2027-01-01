-- The plan for the day: a truck can have more next steps than loads, and a draft of them.

LOCK TABLE trip, truck, booking, freight, company, money_transaction;

-- An empty drive has no load, and a step can begin later than it could, because the driver
-- rests until then. Everything that is booked already is a load, and stays as it is.
ALTER TABLE booking
    ALTER COLUMN freight_id DROP NOT NULL,
    ADD COLUMN goal       text REFERENCES city, -- of an empty drive
    ADD COLUMN not_before timestamptz,          -- null to go on at once
    ADD CHECK (num_nonnulls(freight_id, goal) = 1),
    DROP CONSTRAINT booking_seq_check,
    ADD CONSTRAINT booking_seq_check CHECK (seq > 0);

-- Giving loads back more than once in a real day costs more now. What somebody has taken before
-- this version keeps its old price. That is true for every load that is there now, and whoever
-- takes one from now on writes false. No row changes here: the oldest ones break a rule that is
-- newer than they are, so nobody can write them again.
ALTER TABLE freight ADD COLUMN old_fee boolean NOT NULL DEFAULT true;
ALTER TABLE freight ALTER COLUMN old_fee SET DEFAULT false;

-- When a company has given a load back the last time and paid for it.
ALTER TABLE company ADD COLUMN gave_back_at timestamptz;
UPDATE company SET gave_back_at = m.at FROM (SELECT company_id, max(at) AS at FROM money_transaction WHERE kind = 'cancel_fee' GROUP BY company_id) m WHERE m.company_id = company.id;

-- The road of a trip can lead past the same place twice, such as to a trailer, back, and there
-- again with the load. The vehicle waits each time if there is trouble, but only one of them was
-- in here. A check still happens once.
ALTER TABLE incident DROP CONSTRAINT incident_once;
CREATE UNIQUE INDEX incident_once ON incident (trip_id, trouble_id, kind) WHERE kind <> 'trouble';
CREATE UNIQUE INDEX incident_place ON incident (trip_id, trouble_id, leg, at_ms) WHERE kind = 'trouble';

-- What a player only thinks about. Nothing in it is taken, so a load in it can be gone at
-- any time, and nobody else learns of it.
CREATE TABLE draft (
    truck_id   bigint PRIMARY KEY REFERENCES truck,
    steps      jsonb NOT NULL, -- in their order, see DraftStep
    version    int NOT NULL,   -- counts the changes, for two pages that are open at the same time
    changed_at timestamptz NOT NULL
);
