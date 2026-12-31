-- The plan for the day: a truck can have more next steps than loads, and a draft of them.

LOCK TABLE truck, booking;

-- An empty drive has no load, and a step can begin later than it could, because the driver
-- rests until then. Everything that is booked already is a load, and stays as it is.
ALTER TABLE booking
    ALTER COLUMN freight_id DROP NOT NULL,
    ADD COLUMN goal       text REFERENCES city, -- of an empty drive
    ADD COLUMN not_before timestamptz,          -- null to go on at once
    ADD CHECK (num_nonnulls(freight_id, goal) = 1),
    DROP CONSTRAINT booking_seq_check,
    ADD CONSTRAINT booking_seq_check CHECK (seq > 0);

-- What a player only thinks about. Nothing in it is taken, so a load in it can be gone at
-- any time, and nobody else learns of it.
CREATE TABLE draft (
    truck_id   bigint PRIMARY KEY REFERENCES truck,
    steps      jsonb NOT NULL, -- in their order, see DraftStep
    version    int NOT NULL,   -- counts the changes, for two pages that are open at the same time
    changed_at timestamptz NOT NULL
);
