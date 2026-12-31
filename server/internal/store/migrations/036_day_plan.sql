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

-- Giving back more than one load in a real day costs more now. Loads that somebody has taken
-- before this version keep their old price.
ALTER TABLE freight ADD COLUMN old_fee boolean NOT NULL DEFAULT false;
UPDATE freight SET old_fee = true WHERE id IN (SELECT freight_id FROM booking WHERE state = 'waiting' UNION SELECT freight_id FROM trip WHERE state IN ('active', 'paused'));

-- When a company has given a load back the last time and paid for it.
ALTER TABLE company ADD COLUMN gave_back_at timestamptz;
UPDATE company SET gave_back_at = m.at FROM (SELECT company_id, max(at) AS at FROM money_transaction WHERE kind = 'cancel_fee' GROUP BY company_id) m WHERE m.company_id = company.id;

-- What a player only thinks about. Nothing in it is taken, so a load in it can be gone at
-- any time, and nobody else learns of it.
CREATE TABLE draft (
    truck_id   bigint PRIMARY KEY REFERENCES truck,
    steps      jsonb NOT NULL, -- in their order, see DraftStep
    version    int NOT NULL,   -- counts the changes, for two pages that are open at the same time
    changed_at timestamptz NOT NULL
);
