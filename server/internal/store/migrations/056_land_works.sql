-- What the buildings at the stops do for the own trains, planes and boats.
LOCK TABLE carrier_trip;

-- The levels of the own cranes with which a trip was planned. It keeps them, whatever happens to the cranes.
ALTER TABLE carrier_trip
    ADD COLUMN crane_from int NOT NULL DEFAULT 0 CHECK (crane_from BETWEEN 0 AND 3),
    ADD COLUMN crane_to   int NOT NULL DEFAULT 0 CHECK (crane_to BETWEEN 0 AND 3);
