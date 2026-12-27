-- Trucks load and unload at places, of which every city has several.

-- Derived from OpenStreetMap (ODbL), like the roads below, and kept apart from
-- game data on purpose. The server adds the places when it starts.
CREATE TABLE place (
    id      text PRIMARY KEY,
    city_id text NOT NULL REFERENCES city,
    kind    text NOT NULL CHECK (kind IN ('port', 'rail', 'industrial', 'warehouse', 'market')),
    name    text NOT NULL,
    lon     double precision NOT NULL,
    lat     double precision NOT NULL,
    UNIQUE (id, city_id) -- so that others can refer to a place in its own city
);

-- Roads now lead from place to place. Those without places are older and lead
-- from city to city. They stay only for the trips and bookings that use them.
--
-- Players get the public id. Nobody can guess it, so it does not matter which
-- roads are known already. The other one counts up and stays on the server.
DELETE FROM route_cache r WHERE NOT EXISTS (SELECT FROM trip t WHERE t.route_id = r.id)
    AND NOT EXISTS (SELECT FROM booking b WHERE b.route_id = r.id);
ALTER TABLE route_cache
    DROP CONSTRAINT route_cache_from_city_to_city_vehicle_class_key,
    ADD COLUMN from_place text,
    ADD COLUMN to_place   text,
    ADD COLUMN public_id  uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    ADD FOREIGN KEY (from_place, from_city) REFERENCES place (id, city_id),
    ADD FOREIGN KEY (to_place, to_city) REFERENCES place (id, city_id),
    ADD CHECK ((from_place IS NULL) = (to_place IS NULL)),
    ADD UNIQUE (from_place, to_place, vehicle_class);

-- A trip is a list of legs, one after the other, and each has its own road.
CREATE TABLE trip_leg (
    trip_id  bigint NOT NULL REFERENCES trip,
    seq      int NOT NULL,
    route_id bigint NOT NULL REFERENCES route_cache,
    loaded   boolean NOT NULL, -- carries the freight of the trip
    PRIMARY KEY (trip_id, seq)
);
INSERT INTO trip_leg SELECT id, 0, route_id, freight_id IS NOT NULL FROM trip;

ALTER TABLE trip
    ADD COLUMN from_city text REFERENCES city,
    ADD COLUMN to_city   text REFERENCES city,
    ADD COLUMN to_place  text, -- null only for trips that ended before there were places
    ADD FOREIGN KEY (to_place, to_city) REFERENCES place (id, city_id);
UPDATE trip t SET from_city = r.from_city, to_city = r.to_city FROM route_cache r WHERE r.id = t.route_id;
ALTER TABLE trip
    ALTER COLUMN from_city SET NOT NULL,
    ALTER COLUMN to_city SET NOT NULL,
    DROP COLUMN route_id;

-- The progress of a stage counts on its own leg.
ALTER TABLE trip_segment ADD COLUMN leg int NOT NULL DEFAULT 0;
ALTER TABLE trip_segment ALTER COLUMN leg DROP DEFAULT;

-- The short drive to the load, if it waits at another place than the truck.
ALTER TABLE booking ADD COLUMN approach_id bigint REFERENCES route_cache;

-- The checks are not valid for rows from before, because there are no places
-- yet. The server gives one to every row that still needs it when it starts.
ALTER TABLE truck
    ADD COLUMN place_id text, -- null while on a trip, like the city
    ADD FOREIGN KEY (place_id, city_id) REFERENCES place (id, city_id),
    ADD CONSTRAINT truck_stands_at_a_place CHECK ((place_id IS NULL) = (city_id IS NULL)) NOT VALID;
ALTER TABLE freight
    ADD COLUMN from_place text,
    ADD COLUMN to_place   text,
    ADD FOREIGN KEY (from_place, from_city) REFERENCES place (id, city_id),
    ADD FOREIGN KEY (to_place, to_city) REFERENCES place (id, city_id),
    ADD CONSTRAINT freight_has_places CHECK (from_place IS NOT NULL AND to_place IS NOT NULL) NOT VALID;
