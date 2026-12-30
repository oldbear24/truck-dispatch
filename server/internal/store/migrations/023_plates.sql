-- Number plates.

-- An older server should not run any more. If one does, it has to wait from here on, see
-- 018. These are all tables that change or get a new reference, in the order in which a
-- trip takes them.
LOCK TABLE truck, trailer, service_truck, money_transaction;

-- The number plates of all vehicles. The server gives one to those from before when it
-- starts, because the usual ones follow from the city. They stay when a vehicle is sold.
CREATE TABLE plate (
    plain            text PRIMARY KEY, -- only letters and numbers, so that nobody has the same one with other spaces
    country          text NOT NULL,
    text             text NOT NULL,
    is_own           boolean NOT NULL DEFAULT false, -- the player has chosen the text
    truck_id         bigint UNIQUE REFERENCES truck ON DELETE CASCADE, -- nobody ever deletes one
    trailer_id       bigint UNIQUE REFERENCES trailer ON DELETE CASCADE,
    service_truck_id bigint UNIQUE REFERENCES service_truck ON DELETE CASCADE,
    CHECK (num_nonnulls(truck_id, trailer_id, service_truck_id) = 1)
);

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate'));
