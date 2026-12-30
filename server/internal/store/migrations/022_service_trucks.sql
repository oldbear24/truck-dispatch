-- Service trucks of companies, and strangers who call them.

-- An older server should not run any more. If one does, it has to wait from here on, see
-- 018. These are all tables that change or get a new reference, in the order in which a trip takes them.
LOCK TABLE incident, route_cache, yard, money_transaction, ledger_entry;

-- They belong to a workshop. How many of them there are follows from its level. The rows
-- stay when it is torn down, so they have the same names if it comes back.
CREATE TABLE service_truck (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    yard_id      bigint NOT NULL REFERENCES yard,
    number       int NOT NULL CHECK (number > 0), -- within the yard
    name         text NOT NULL,
    helps_others boolean NOT NULL DEFAULT true, -- other companies with a broken vehicle
    UNIQUE (yard_id, number)
);
INSERT INTO service_truck (yard_id, number, name)
    SELECT b.yard_id, n.number, n.name FROM building b JOIN (VALUES (1, 1, 'Helper'), (2, 3, 'Second helper')) AS n (number, level, name) ON b.level >= n.level
    WHERE b.kind = 'workshop' ORDER BY b.yard_id, n.number;

-- Roads from a site to places where somebody could stand who needs help. Each site has some
-- of them, and they are used again and again. They are found by a route planner, which
-- timed events never ask.
CREATE TABLE call_spot (
    id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    site_id  text NOT NULL,
    route_id bigint NOT NULL REFERENCES route_cache,
    near     text NOT NULL, -- village or town
    lon      double precision NOT NULL,
    lat      double precision NOT NULL
);
CREATE INDEX call_spot_site ON call_spot (site_id);

-- Strangers who wait for an answer. Only the company of the yard sees them. One that nobody
-- has answered is deleted later.
CREATE TABLE service_call (
    id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    yard_id  bigint NOT NULL REFERENCES yard,
    spot_id  bigint NOT NULL REFERENCES call_spot,
    cause    text NOT NULL,
    vehicle  text NOT NULL,
    work_ms  bigint NOT NULL CHECK (work_ms > 0), -- game time
    pays     bigint NOT NULL CHECK (pays >= 0),
    began_at timestamptz NOT NULL,
    until    timestamptz NOT NULL,
    taken_at timestamptz -- null as long as nobody has
);
CREATE INDEX service_call_yard ON service_call (yard_id, until);

-- The roads from service trucks to a vehicle that has broken down, as far as they are found.
-- The player and the owner of the truck know them, and nobody else before it drives there.
CREATE TABLE help_road (
    incident_id bigint NOT NULL REFERENCES incident,
    yard_id     bigint NOT NULL REFERENCES yard,
    site_id     text NOT NULL, -- where the yard was then
    route_id    bigint REFERENCES route_cache, -- null if there is none, or if it is too far
    PRIMARY KEY (incident_id, yard_id)
);
ALTER TABLE incident ADD COLUMN sought_help boolean NOT NULL DEFAULT false; -- somebody has looked for these roads

-- What a service truck does or has done. All times are worked out once, when somebody sends
-- it, and never change. So whoever waits for it can count on them.
CREATE TABLE service_job (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    service_truck_id bigint NOT NULL REFERENCES service_truck,
    kind             text NOT NULL CHECK (kind IN ('own', 'neighbour', 'stranger')),
    incident_id      bigint UNIQUE REFERENCES incident, -- of the vehicle that waits
    call_id          bigint UNIQUE REFERENCES service_call,
    route_id         bigint NOT NULL REFERENCES route_cache, -- there, and back again on the same one
    near             text NOT NULL,
    cause            text NOT NULL,
    pays             bigint NOT NULL CHECK (pays >= 0), -- to the owner, when the work is done. An own vehicle pays with its trip.
    costs            bigint NOT NULL CHECK (costs >= 0),
    starts_at        timestamptz NOT NULL,
    there_at         timestamptz NOT NULL,
    ready_at         timestamptz NOT NULL,
    back_at          timestamptz NOT NULL,
    CHECK (starts_at <= there_at AND there_at <= ready_at AND ready_at <= back_at),
    CHECK ((kind = 'stranger') = (call_id IS NOT NULL) AND (kind <> 'stranger') = (incident_id IS NOT NULL))
);
CREATE INDEX service_job_truck ON service_job (service_truck_id, back_at);
CREATE INDEX service_job_back ON service_job (back_at);

ALTER TABLE yard ADD COLUMN calls_at timestamptz; -- when there can be new calls. Null without a workshop.

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job'));
ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts', 'dispatcher', 'cancel_fees', 'service', 'fines', 'property', 'yard', 'yard_income', 'service_income'));
