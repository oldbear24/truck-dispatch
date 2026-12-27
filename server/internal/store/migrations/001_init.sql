-- One row: the clock is fixed when the world is created.
CREATE TABLE world (
    only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
    epoch    timestamptz NOT NULL,
    speed    double precision NOT NULL CHECK (speed > 0)
);

CREATE TABLE city (
    id      text PRIMARY KEY,
    name    text NOT NULL,
    country text NOT NULL,
    lon     double precision NOT NULL,
    lat     double precision NOT NULL
);

-- Derived from OpenStreetMap (ODbL). Kept apart from game data on purpose.
CREATE TABLE route_cache (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    from_city     text NOT NULL REFERENCES city,
    to_city       text NOT NULL REFERENCES city,
    vehicle_class text NOT NULL,
    meters        bigint NOT NULL,
    drive_ms      bigint NOT NULL,
    points        jsonb NOT NULL, -- [[lon, lat, driving ms since start], ...]
    UNIQUE (from_city, to_city, vehicle_class)
);

CREATE TABLE truck (
    id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name     text NOT NULL,
    city_id  text REFERENCES city, -- null while on a trip
    hours    jsonb NOT NULL,       -- driver hours as of hours_at
    hours_at timestamptz NOT NULL
);

CREATE TABLE trip (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    truck_id        bigint NOT NULL REFERENCES truck,
    route_id        bigint NOT NULL REFERENCES route_cache,
    idempotency_key uuid NOT NULL UNIQUE,
    state           text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'done')),
    current_seq     int NOT NULL DEFAULT 0,
    departed_at     timestamptz NOT NULL,
    arrives_at      timestamptz NOT NULL,
    hours_after     jsonb NOT NULL
);
CREATE UNIQUE INDEX trip_one_active_per_truck ON trip (truck_id) WHERE state = 'active';

CREATE TABLE trip_segment (
    trip_id       bigint NOT NULL REFERENCES trip,
    seq           int NOT NULL,
    kind          text NOT NULL,
    starts_at     timestamptz NOT NULL,
    ends_at       timestamptz NOT NULL,
    drive_from_ms bigint NOT NULL,
    drive_to_ms   bigint NOT NULL,
    PRIMARY KEY (trip_id, seq)
);

CREATE TABLE game_event (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_at     timestamptz NOT NULL,
    kind       text NOT NULL,
    payload    jsonb NOT NULL,
    done_at    timestamptz,
    attempts   int NOT NULL DEFAULT 0,
    retry_at   timestamptz,
    last_error text
);
CREATE INDEX game_event_due ON game_event (run_at, id) WHERE done_at IS NULL;
