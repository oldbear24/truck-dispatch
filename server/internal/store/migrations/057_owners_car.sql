-- The small car of the owner of a company, for fun. It is not a vehicle like the others: nothing that counts, plans or
-- shows those knows about it, and it never shows a market.
LOCK TABLE company, money_transaction;

CREATE TABLE owner_car (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id   bigint NOT NULL REFERENCES company,
    model        text NOT NULL,
    name         text NOT NULL,
    look         jsonb NOT NULL DEFAULT '{}', -- its colours
    paid         bigint NOT NULL CHECK (paid > 0),
    since        timestamptz NOT NULL,
    before_meters bigint NOT NULL DEFAULT 0 CHECK (before_meters >= 0), -- its life before, 0 for a new one
    before_years  int NOT NULL DEFAULT 0 CHECK (before_years >= 0),
    meters       bigint NOT NULL DEFAULT 0 CHECK (meters >= 0),
    at           jsonb, -- where it stands: lon, lat and a name. Null while it drives.
    hours        jsonb NOT NULL, -- of the owner, as for a driver
    hours_at     timestamptz NOT NULL,
    gone_at      timestamptz
);
CREATE UNIQUE INDEX owner_car_one ON owner_car (company_id) WHERE gone_at IS NULL;

LOCK TABLE plate;
ALTER TABLE plate
    ADD COLUMN owner_car_id bigint UNIQUE REFERENCES owner_car ON DELETE CASCADE,
    DROP CONSTRAINT plate_check,
    ADD CONSTRAINT plate_check CHECK (num_nonnulls(truck_id, trailer_id, service_truck_id, used_ad_id, barn_find_id, owner_car_id) = 1);

-- What somebody has asked for. It is good for a few minutes, and counts for how often one may ask.
CREATE TABLE car_quote (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id bigint NOT NULL REFERENCES company,
    car_id     bigint NOT NULL REFERENCES owner_car,
    at         timestamptz NOT NULL,
    route_id   bigint REFERENCES route_cache, -- null if there is no way
    from_at    jsonb NOT NULL, -- where the car stood then
    to_at      jsonb NOT NULL,
    fuel       bigint NOT NULL DEFAULT 0 CHECK (fuel >= 0),
    wear       bigint NOT NULL DEFAULT 0 CHECK (wear >= 0)
);
CREATE INDEX car_quote_company ON car_quote (company_id, at);

CREATE TABLE car_trip (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    car_id      bigint NOT NULL REFERENCES owner_car,
    route_id    bigint NOT NULL REFERENCES route_cache,
    from_at     jsonb NOT NULL,
    to_at       jsonb NOT NULL,
    state       text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'done')),
    departed_at timestamptz NOT NULL,
    arrives_at  timestamptz NOT NULL,
    turned_at   timestamptz, -- it goes back on the same road since then
    meters      bigint NOT NULL CHECK (meters >= 0), -- of the whole way, with the way back
    cost        bigint NOT NULL CHECK (cost >= 0),
    segments    jsonb NOT NULL,
    hours_after jsonb NOT NULL
);
CREATE UNIQUE INDEX car_trip_active ON car_trip (car_id) WHERE state = 'active';

-- What the owner of a company has seen from close by.
CREATE TABLE car_seen (
    company_id bigint NOT NULL REFERENCES company,
    sight      text NOT NULL,
    at         timestamptz NOT NULL,
    PRIMARY KEY (company_id, sight)
);

-- Where the car has been counts like a trip of a vehicle: for the road map, the great roads, the postcards and the album.
LOCK TABLE trip, route_cache, truck, place, city;
ALTER TABLE car_trip
    ADD COLUMN is_on_map   boolean NOT NULL DEFAULT false,
    ADD COLUMN great_roads int NOT NULL DEFAULT 0;
CREATE INDEX car_trip_left ON car_trip (id) WHERE state = 'done';
ALTER TABLE driven_road
    DROP CONSTRAINT driven_road_pkey,
    ALTER COLUMN trip_id DROP NOT NULL,
    ADD COLUMN car_trip_id bigint UNIQUE REFERENCES car_trip,
    ADD CONSTRAINT driven_road_trip UNIQUE (trip_id),
    ADD CONSTRAINT driven_road_is_of_one CHECK (num_nonnulls(trip_id, car_trip_id) = 1);
ALTER TABLE great_road
    ALTER COLUMN trip_id DROP NOT NULL,
    ADD COLUMN car_trip_id bigint REFERENCES car_trip,
    ADD CONSTRAINT great_road_is_of_one CHECK (num_nonnulls(trip_id, car_trip_id) = 1);
ALTER TABLE postcard
    ALTER COLUMN trip_id DROP NOT NULL,
    ADD COLUMN car_trip_id bigint REFERENCES car_trip,
    ADD CONSTRAINT postcard_is_of_one CHECK (num_nonnulls(trip_id, car_trip_id) = 1);
ALTER TABLE sticker
    ALTER COLUMN truck_id DROP NOT NULL,
    ADD COLUMN car_id bigint REFERENCES owner_car,
    ADD CONSTRAINT sticker_is_from_one CHECK (num_nonnulls(truck_id, car_id) = 1);

-- A small job that the owner has taken. Those that wait are not stored: they follow from the time and the place.
LOCK TABLE used_ad;
CREATE TABLE car_job (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    car_id     bigint NOT NULL REFERENCES owner_car,
    offer      text NOT NULL, -- which one it was, so that nobody gets it twice
    kind       text NOT NULL CHECK (kind IN ('papers', 'part', 'driver', 'truck', 'land')),
    state      text NOT NULL CHECK (state IN ('toStart', 'toGoal', 'done', 'gone')),
    from_at    jsonb, -- null if it has only a goal
    to_at      jsonb NOT NULL,
    pays       bigint NOT NULL CHECK (pays >= 0),
    ad_id      bigint REFERENCES used_ad ON DELETE SET NULL,
    site       text, -- for a yard
    tells      jsonb, -- what the owner has found out about a site
    taken_at   timestamptz NOT NULL,
    ended_at   timestamptz,
    UNIQUE (company_id, offer),
    CHECK ((ended_at IS NULL) = (state IN ('toStart', 'toGoal')))
);
CREATE UNIQUE INDEX car_job_one ON car_job (company_id) WHERE ended_at IS NULL;
CREATE INDEX car_job_ad ON car_job (ad_id) WHERE ad_id IS NOT NULL;

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair', 'inspection', 'barn',
        'carrier', 'line_trip', 'line_trip_back', 'line_emergency', 'hired_truck', 'line_order', 'line_fee',
        'school', 'line_payment', 'wagons', 'small_work'));
