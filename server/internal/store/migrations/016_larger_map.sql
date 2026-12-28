-- Better roads when the map has grown.

-- A better road is a row of its own. The old one stays for every trip, booking
-- and offer that has it, and for the reports. Between two places, a class of
-- vehicle has at most one road that is not replaced.
ALTER TABLE route_cache
    ADD COLUMN is_replaced boolean NOT NULL DEFAULT false,
    -- How far the map reached when somebody last asked for this road, see
    -- growths in renew.go.
    ADD COLUMN map_level   int NOT NULL DEFAULT 0,
    DROP CONSTRAINT route_cache_from_place_to_place_vehicle_class_key;
CREATE UNIQUE INDEX route_cache_current ON route_cache (from_place, to_place, vehicle_class) WHERE NOT is_replaced;

-- The road for which an offer was made. Its reward and its time fit only that
-- one. Null for loads that were taken before, and for those of older worlds
-- until the server starts.
ALTER TABLE freight ADD COLUMN road_id bigint REFERENCES route_cache ON DELETE SET NULL;
