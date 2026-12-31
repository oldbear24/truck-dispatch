-- Two collections: badges for great roads, and an album of what one sees in "Ride along".

-- See 018.
LOCK TABLE trip, truck, route_cache, company;

-- The great roads are a list in the code, see places.GreatRoads. These say how many of them
-- somebody has looked for on a road and on a trip. The server does that in the background, also
-- for everything from before, and again when the list has become longer.
ALTER TABLE route_cache ADD COLUMN great_roads int NOT NULL DEFAULT 0;
ALTER TABLE trip ADD COLUMN great_roads int NOT NULL DEFAULT 0;
CREATE INDEX route_cache_great_roads ON route_cache (great_roads);
CREATE INDEX trip_great_roads ON trip (great_roads) WHERE state = 'done';

-- Where a road leads along a great one, as driving time.
CREATE TABLE great_road_way (
    route_id bigint NOT NULL REFERENCES route_cache,
    road     text NOT NULL,
    from_ms  bigint NOT NULL,
    to_ms    bigint NOT NULL CHECK (to_ms >= from_ms),
    PRIMARY KEY (route_id, road)
);

-- The first trip of a company along each of them.
CREATE TABLE great_road (
    company_id bigint NOT NULL REFERENCES company,
    road       text NOT NULL,
    trip_id    bigint NOT NULL REFERENCES trip,
    at         timestamptz NOT NULL, -- when it was over
    PRIMARY KEY (company_id, road)
);
CREATE INDEX great_road_trip ON great_road (trip_id);

-- What a player has found, see Stickers in the code. It is worth nothing but joy, so nobody
-- checks whether it was really there.
CREATE TABLE sticker (
    company_id bigint NOT NULL REFERENCES company,
    sticker    text NOT NULL,
    at         timestamptz NOT NULL,
    city_id    text NOT NULL REFERENCES city, -- the next one
    truck_id   bigint NOT NULL REFERENCES truck, -- also of another company
    PRIMARY KEY (company_id, sticker)
);
