-- Trains, planes and boats from a dealer: leased ones, and those that have gone again.
ALTER TABLE carrier ADD COLUMN gone_at timestamptz; -- sold or given back. Its trips and its diary stay.
CREATE INDEX carrier_company ON carrier (company_id, line) WHERE gone_at IS NULL;

CREATE TABLE carrier_lease (
    carrier_id bigint PRIMARY KEY REFERENCES carrier,
    deposit    bigint NOT NULL CHECK (deposit >= 0),
    payment    bigint NOT NULL CHECK (payment > 0),
    days       int NOT NULL CHECK (days > 0), -- game days from one payment to the next
    next_at    timestamptz NOT NULL,
    missed     int NOT NULL DEFAULT 0 -- payments in a row that the company still owes
);
