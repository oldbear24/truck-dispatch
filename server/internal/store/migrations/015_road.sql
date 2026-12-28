-- Real places to stop, trouble on the road, breakdowns and messages of drivers.

-- Derived from OpenStreetMap (ODbL), like the roads themselves.
ALTER TABLE route_cache
    ADD COLUMN stops      jsonb, -- along the road, by driving time. Null until somebody has looked for them.
    ADD COLUMN stop_ids   text[] NOT NULL DEFAULT '{}', -- those right at the road
    ADD COLUMN has_looked boolean NOT NULL DEFAULT false, -- also for stops away from the road
    ADD COLUMN detour_to  text; -- set for a road that leads to a stop or around a trouble. It has no places.
CREATE INDEX route_cache_stops ON route_cache USING gin (stop_ids);
CREATE INDEX route_cache_unlooked ON route_cache (id) WHERE NOT has_looked;

-- What a trip was worked out from, so that it can be done again when something
-- happens on the way. Null for trips from before, to which nothing happens. It
-- has the secret of the driver, so it never leaves the server.
ALTER TABLE trip
    ADD COLUMN plan         jsonb,
    ADD COLUMN extra_meters bigint NOT NULL DEFAULT 0, -- on other roads than those of the legs
    ADD COLUMN service      bigint NOT NULL DEFAULT 0 CHECK (service >= 0);

-- Other roads than those of the legs, for a stop or around a trouble.
CREATE TABLE trip_detour (
    trip_id  bigint NOT NULL REFERENCES trip,
    seq      int NOT NULL,
    route_id bigint NOT NULL REFERENCES route_cache,
    meters   bigint NOT NULL, -- longer than the part of the leg that it replaces
    PRIMARY KEY (trip_id, seq)
);
ALTER TABLE trip_segment
    ADD COLUMN detour  int, -- drives on that one and not on the road of the leg
    ADD COLUMN stop_id text, -- where the vehicle stands, or where it goes to or comes from
    ADD COLUMN cause   text; -- why it stands on the road

-- Something on the road that everybody sees.
CREATE TABLE trouble (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind      text NOT NULL,
    stop_id   text NOT NULL, -- it is on the road there
    lon       double precision NOT NULL,
    lat       double precision NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at   timestamptz NOT NULL,
    delay_ms  bigint NOT NULL CHECK (delay_ms > 0), -- game time that each vehicle waits
    by_admin  boolean NOT NULL DEFAULT false
);
CREATE INDEX trouble_end ON trouble (ends_at);

-- What has happened to one trip.
CREATE TABLE incident (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    trip_id     bigint NOT NULL REFERENCES trip,
    kind        text NOT NULL CHECK (kind IN ('breakdown', 'trouble')),
    cause       text NOT NULL, -- which one
    trouble_id  bigint REFERENCES trouble,
    leg         int NOT NULL,
    at_ms       bigint NOT NULL, -- driving time on the leg
    happened_at timestamptz NOT NULL,
    hold_ms     bigint NOT NULL CHECK (hold_ms >= 0), -- game time that the vehicle stands there, as things are now
    price       bigint NOT NULL DEFAULT 0 CHECK (price >= 0),
    choice      text, -- of the player, null as long as there is none
    around      jsonb, -- the other road, if the vehicle does not wait
    UNIQUE (trip_id, trouble_id)
);
CREATE INDEX incident_trip ON incident (trip_id);

CREATE TABLE driver_message (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id  bigint NOT NULL REFERENCES company,
    incident_id bigint NOT NULL UNIQUE REFERENCES incident,
    truck_id    bigint NOT NULL REFERENCES truck,
    driver_id   bigint NOT NULL REFERENCES driver,
    at          timestamptz NOT NULL,
    until       timestamptz NOT NULL, -- an answer is possible
    near        text NOT NULL, -- village or town
    text        text NOT NULL,
    answer      text,
    answered_at timestamptz,
    read_at     timestamptz,
    told        boolean NOT NULL DEFAULT false -- the notifications have looked at it
);
CREATE INDEX driver_message_company ON driver_message (company_id, id);
CREATE INDEX driver_message_untold ON driver_message (id) WHERE NOT told;

ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts', 'dispatcher', 'cancel_fees', 'service'));
