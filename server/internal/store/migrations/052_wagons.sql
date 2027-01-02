-- Own wagons of a company. They go along with its trains by themselves.
LOCK TABLE company, money_transaction;

CREATE TABLE line_wagon (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    line       text NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('closed', 'open', 'container', 'cooled')),
    stop       text NOT NULL, -- where it stands, or from where it has left
    trip_id    bigint REFERENCES carrier_trip, -- planned or on the way, null for one that stands free
    paid       bigint NOT NULL CHECK (paid > 0), -- cents
    since      timestamptz NOT NULL,
    gone_at    timestamptz, -- sold
    CHECK (trip_id IS NULL OR gone_at IS NULL)
);
CREATE INDEX line_wagon_company ON line_wagon (company_id, line, kind, stop) WHERE gone_at IS NULL;
CREATE INDEX line_wagon_trip ON line_wagon (trip_id) WHERE trip_id IS NOT NULL;

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair', 'inspection', 'barn',
        'carrier', 'line_trip', 'line_trip_back', 'line_emergency', 'hired_truck', 'line_order', 'line_fee',
        'school', 'line_payment', 'wagons'));
