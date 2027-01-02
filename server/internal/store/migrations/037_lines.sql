-- Own trains, and later boats and planes: a line is a way with two stops, and a carrier is what a
-- company owns on it. All of this stays empty as long as the server has no lines, see OWN_LINES.

LOCK TABLE freight, money_transaction, ledger_entry;

CREATE TABLE carrier (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    line       text NOT NULL, -- the server knows them
    number     int NOT NULL, -- within the company
    model      text NOT NULL,
    stop       text, -- where it stands, one of the two ends of its line. Null on the way.
    bought_at  timestamptz NOT NULL,
    price      bigint NOT NULL CHECK (price >= 0),
    UNIQUE (company_id, number)
);

CREATE TABLE carrier_trip (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    carrier_id   bigint NOT NULL REFERENCES carrier,
    from_stop    text NOT NULL,
    to_stop      text NOT NULL,
    state        text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'underway', 'done', 'cancelled')),
    departs_at   timestamptz NOT NULL,
    drive_ms     bigint NOT NULL CHECK (drive_ms > 0), -- real time for the whole way, without any stay
    unload_ms    bigint NOT NULL CHECK (unload_ms >= 0), -- after that
    arrives_at   timestamptz NOT NULL, -- when the loads are in the store
    tonnes       double precision NOT NULL,
    cost         bigint NOT NULL CHECK (cost >= 0), -- paid already

    -- What happens on the way. Nobody may learn of it before asked_at is there.
    strikes_at   timestamptz,
    asked_at     timestamptz,
    decide_until timestamptz,
    choice       text,
    goes_on_at   timestamptz,
    CHECK (num_nulls(asked_at, decide_until) <> 1),
    CHECK (num_nulls(choice, goes_on_at) <> 1)
);
CREATE UNIQUE INDEX carrier_trip_open ON carrier_trip (carrier_id) WHERE state IN ('planned', 'underway');

-- An order of a customer. It is an offer to everybody until a company takes it.
CREATE TABLE line_order (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    line         text NOT NULL,
    from_stop    text NOT NULL,
    to_stop      text NOT NULL,
    from_place   text NOT NULL REFERENCES place, -- of the customers
    to_place     text NOT NULL REFERENCES place,
    first_road   bigint REFERENCES route_cache ON DELETE SET NULL, -- to the stop
    first_meters bigint NOT NULL,
    first_ms     bigint NOT NULL, -- game time that a truck drives
    last_road    bigint REFERENCES route_cache ON DELETE SET NULL, -- away from the other one
    last_meters  bigint NOT NULL,
    last_ms      bigint NOT NULL,
    cargo        text NOT NULL,
    loads        int NOT NULL CHECK (loads > 0),
    tonnes       double precision NOT NULL CHECK (tonnes > 0), -- of each load
    pay          bigint NOT NULL CHECK (pay > 0), -- for all together
    is_easy      boolean NOT NULL,
    expires_at   timestamptz NOT NULL, -- of the offer
    due_ms       bigint NOT NULL, -- real time after taking it
    company_id   bigint REFERENCES company,
    state        text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'taken', 'done', 'given_back')),
    due_at       timestamptz,
    ended_at     timestamptz,
    paid         bigint,
    CHECK ((state = 'open') = (company_id IS NULL)),
    CHECK ((company_id IS NULL) = (due_at IS NULL)),
    CHECK ((state = 'done') = (paid IS NOT NULL))
);
CREATE INDEX line_order_open ON line_order (line, from_stop) WHERE state = 'open';
CREATE INDEX line_order_company ON line_order (company_id, id) WHERE company_id IS NOT NULL;

-- One load of a truck. It always is somewhere, so that a restart never loses it.
CREATE TABLE line_load (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id     bigint NOT NULL REFERENCES line_order,
    state        text NOT NULL DEFAULT 'customer' CHECK (state IN ('customer', 'hired', 'stored', 'aboard', 'far', 'far_hired', 'delivered')),
    freight_id   bigint UNIQUE REFERENCES freight, -- for an own truck that brings it to the stop, or away from the other one
    trip_id      bigint REFERENCES carrier_trip, -- with which it goes, or has gone
    place        int, -- on that trip
    arrives_at   timestamptz, -- with a hired truck
    delivered_at timestamptz,
    CHECK ((state IN ('hired', 'far_hired')) = (arrives_at IS NOT NULL)),
    CHECK ((state = 'delivered') = (delivered_at IS NOT NULL)),
    CHECK (state <> 'aboard' OR trip_id IS NOT NULL)
);
CREATE INDEX line_load_order ON line_load (order_id);
CREATE INDEX line_load_trip ON line_load (trip_id) WHERE trip_id IS NOT NULL;

-- A load for an own truck. The customer pays for the whole order in the end, and nothing for this
-- part of the way.
ALTER TABLE freight
    ADD COLUMN line_load bigint REFERENCES line_load,
    DROP CONSTRAINT freight_reward_check,
    ADD CONSTRAINT freight_reward_check CHECK (reward > 0 OR reward = 0 AND line_load IS NOT NULL);

ALTER TABLE money_transaction
    ADD COLUMN carrier_id bigint REFERENCES carrier,
    ADD COLUMN line_order bigint REFERENCES line_order,
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair', 'inspection', 'barn',
        'carrier', 'line_trip', 'line_trip_back', 'line_emergency', 'hired_truck', 'line_order', 'line_fee'));
CREATE UNIQUE INDEX money_transaction_line_order ON money_transaction (line_order) WHERE kind = 'line_order'; -- an order is paid once
ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts', 'dispatcher', 'cancel_fees', 'service', 'fines', 'property', 'yard', 'yard_income', 'service_income',
        'lines'));
