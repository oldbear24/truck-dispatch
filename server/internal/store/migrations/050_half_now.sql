-- A third way to pay for a train, a plane or a boat: half now, and the rest in 32 payments.
LOCK TABLE carrier, line_order, game_event, money_transaction;

CREATE TABLE carrier_debt (
    carrier_id bigint PRIMARY KEY REFERENCES carrier,
    later      bigint NOT NULL CHECK (later > 0), -- the second half of the price, in cents
    fee        bigint NOT NULL CHECK (fee >= 0),
    payment    bigint NOT NULL CHECK (payment > 0), -- one of them, the last one is smaller
    left_over  int NOT NULL CHECK (left_over >= 0), -- payments to go, with those that were missed
    missed     int NOT NULL DEFAULT 0 CHECK (missed BETWEEN 0 AND left_over),
    paid       bigint NOT NULL DEFAULT 0 CHECK (paid BETWEEN 0 AND later + fee), -- so far
    next_at    timestamptz NOT NULL,
    ended_at   timestamptz, -- everything is paid
    CHECK ((left_over = 0) = (ended_at IS NOT NULL))
);

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair', 'inspection', 'barn',
        'carrier', 'line_trip', 'line_trip_back', 'line_emergency', 'hired_truck', 'line_order', 'line_fee',
        'school', 'line_payment'));

-- Orders of the lines pay less from now on. Those that somebody has taken keep their pay. All others go,
-- and new ones come at once. So nobody can take one for a pay that he has not seen.
DELETE FROM line_order WHERE state = 'open';
UPDATE game_event SET run_at = now() WHERE kind = 'line_offers' AND done_at IS NULL AND run_at > now();
