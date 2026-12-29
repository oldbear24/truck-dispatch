-- Tanks, and fuel that does not cost the same everywhere.

-- An older server should not run any more. If one does, it has to wait from here on. These
-- are all tables that 018 and 019 change, first in the order in which a trip takes them.
LOCK TABLE trip, truck, booking, trip_segment, trip_detour, incident, route_cache, trouble, company, world;

-- All prices follow from this and from the day of the game, so nobody has to store
-- them. Whoever knows it knows the prices of tomorrow, so it never leaves the server.
ALTER TABLE world ADD COLUMN fuel_secret uuid NOT NULL DEFAULT gen_random_uuid();

-- What is in the tank of a vehicle, and what that has cost in cents. While it is on a
-- trip, it stays what it was at the departure. Every vehicle from before gets a full
-- tank at the usual price of its world, also one on the road. A truck from before there
-- were places has none yet, as in 010 and 013.
ALTER TABLE truck
    ADD COLUMN tank_ml    bigint CHECK (tank_ml >= 0),
    ADD COLUMN tank_value bigint CHECK (tank_value >= 0),
    DROP CONSTRAINT truck_stands_at_a_place;
UPDATE truck SET tank_ml = litres * 1000, tank_value = litres * coalesce((SELECT value FROM price WHERE name = 'fuelPerLitre'), 150)
    FROM (VALUES ('truck', 600), ('van', 80)) AS size (kind, litres) WHERE kind = type;
ALTER TABLE truck
    ALTER COLUMN tank_ml SET NOT NULL,
    ALTER COLUMN tank_value SET NOT NULL,
    ADD CONSTRAINT truck_stands_at_a_place CHECK ((place_id IS NULL) = (city_id IS NULL)) NOT VALID;

-- What a trip does with the tank: before, after, and where it fills up. Null for trips
-- from before. They cost what they were planned with, and leave the tank alone.
ALTER TABLE trip ADD COLUMN tank jsonb;

-- Where the player wants to fill up on a next load. Its "at" is empty if the plan
-- decides. Null for a load that was booked before. The same goes for its trip then.
ALTER TABLE booking ADD COLUMN fuel jsonb;
