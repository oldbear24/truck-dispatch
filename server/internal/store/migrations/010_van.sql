-- What grandfather left: an old van, a customer who still waits, and letters.

-- Vehicles of several types. The game rules say what a type can carry, which
-- roads are open to it and what it costs. The name is what players call it.
ALTER TABLE truck
    ADD COLUMN type text NOT NULL DEFAULT 'truck',
    ADD COLUMN name text NOT NULL DEFAULT 'Božena';
ALTER TABLE truck
    ALTER COLUMN type DROP DEFAULT,
    ALTER COLUMN name DROP DEFAULT;

-- Every company gets an old van besides its truck, with a rested driver. A
-- migration runs once, so nobody can ever get a second one like this. The van
-- has no place yet. The server gives it one when it starts, like the trucks from
-- before there were places.
ALTER TABLE truck DROP CONSTRAINT truck_stands_at_a_place;
INSERT INTO truck (company_id, number, type, name, city_id, hours, hours_at)
    SELECT c.id, coalesce((SELECT max(k.number) FROM truck k WHERE k.company_id = c.id), 0) + 1, 'van', 'Flea',
        c.home_city, '{"extensionsLeft": 2}', c.created_at
    FROM company c ORDER BY c.id;
ALTER TABLE truck ADD CONSTRAINT truck_stands_at_a_place CHECK ((place_id IS NULL) = (city_id IS NULL)) NOT VALID;

-- Vans also drive to the towns around a city. The customer is for the training
-- trip.
ALTER TABLE place
    DROP CONSTRAINT place_kind_check,
    ADD CONSTRAINT place_kind_check CHECK (kind IN ('port', 'rail', 'industrial', 'warehouse', 'market', 'town', 'customer'));

-- Every load is for one type of vehicle, which also decides how long it takes
-- to load it, and the same again to unload it.
ALTER TABLE freight
    ALTER COLUMN tonnes TYPE double precision, -- small loads weigh less than one
    ADD COLUMN vehicle     text NOT NULL DEFAULT 'truck',
    ADD COLUMN handling_ms bigint NOT NULL DEFAULT 3600000,
    -- The training trip of one company, which nobody else may see. It is null for
    -- all other freight.
    ADD COLUMN training_for bigint UNIQUE REFERENCES company;

-- Letters that a company has received. The server knows the texts.
CREATE TABLE letter (
    company_id bigint NOT NULL REFERENCES company,
    id         text NOT NULL,
    at         timestamptz NOT NULL,
    read_at    timestamptz,
    PRIMARY KEY (company_id, id) -- each letter comes once
);
