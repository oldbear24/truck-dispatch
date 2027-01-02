-- When the map gets a new part, an old world opens its border step by step. A new world starts
-- with everything open and has no rows here.

-- See 018.
LOCK TABLE world, world_event, freight;

CREATE TABLE border (
    region    text PRIMARY KEY, -- of the map, see growths in the game
    event_id  bigint UNIQUE REFERENCES world_event, -- since the cities near it send for help. Null as long as the server waits for the new map
    opened_at timestamptz -- null as long as it is closed
);

-- The rest of Poland. Nobody has been there yet, because its cities come with this version.
INSERT INTO border (region) SELECT 'eastern-poland' WHERE EXISTS (SELECT FROM world);
