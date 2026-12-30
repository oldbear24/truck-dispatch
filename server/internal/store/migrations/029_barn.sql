-- Old trucks that somebody finds in barns, and that a company restores step by step.

-- See 018. These are all tables that change or get a new reference, in the order in which a
-- trip takes them.
LOCK TABLE truck, plate, yard, company, driver, money_transaction;

CREATE TABLE barn_find (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id  bigint NOT NULL REFERENCES company,
    model       text NOT NULL, -- nobody may know it before the blanket is gone
    told_by     text NOT NULL CHECK (told_by IN ('driver', 'other', 'letter')),
    driver_id   bigint REFERENCES driver, -- who has seen it, null for a letter
    city_id     text NOT NULL REFERENCES city,
    price       bigint NOT NULL CHECK (price >= 0), -- cents
    way_ms      bigint NOT NULL CHECK (way_ms > 0), -- to the yard, in game time
    heard_at    timestamptz NOT NULL,
    until       timestamptz NOT NULL, -- the farmer waits
    yard_id     bigint REFERENCES yard, -- where it goes. This and all below are null before somebody has bought it.
    bought_at   timestamptz,
    arrives_at  timestamptz,
    uncovered_at timestamptz,
    done        text[] NOT NULL DEFAULT '{}', -- steps, see sim.BarnSteps
    paid        bigint NOT NULL DEFAULT 0 CHECK (paid >= 0), -- cents for everything
    step        text, -- that somebody works on, between these two
    step_from   timestamptz,
    step_until  timestamptz,
    truck_id    bigint UNIQUE REFERENCES truck, -- when it drives again
    finished_at timestamptz,
    CHECK (num_nonnulls(step, step_from, step_until) IN (0, 3)),
    CHECK (num_nonnulls(yard_id, bought_at, arrives_at) IN (0, 3))
);
CREATE INDEX barn_find_company ON barn_find (company_id, heard_at);

-- It has a plate as soon as one can see it, and keeps it as a truck.
ALTER TABLE plate
    ADD COLUMN barn_find_id bigint UNIQUE REFERENCES barn_find ON DELETE CASCADE,
    DROP CONSTRAINT plate_check,
    ADD CONSTRAINT plate_check CHECK (num_nonnulls(truck_id, trailer_id, service_truck_id, used_ad_id, barn_find_id) = 1);

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair', 'inspection', 'barn'));
