-- The own road map: every road that a company has driven lights up, with a percentage.

-- See 018.
LOCK TABLE trip, route_cache, company;

-- Derived from OpenStreetMap (ODbL), like the roads. The server works all of it out in the
-- background, also for the roads and trips from before, and only once for each of them.
ALTER TABLE route_cache ADD COLUMN is_on_grid boolean NOT NULL DEFAULT false;
ALTER TABLE trip ADD COLUMN is_on_map boolean NOT NULL DEFAULT false;
CREATE INDEX route_cache_off_grid ON route_cache (id) WHERE NOT is_on_grid;
CREATE INDEX trip_off_map ON trip (id) WHERE state = 'done' AND NOT is_on_map;

-- The squares of about 1 km through which any road between the places of the game leads.
-- Together they are 100 percent.
CREATE TABLE road_square (
    id      int PRIMARY KEY, -- see routing.Cells
    country text NOT NULL -- such as "DE", of the next stop or place
);

-- What was new for a company on a finished trip. A trip on known roads only has none.
CREATE TABLE driven_road (
    trip_id    bigint PRIMARY KEY REFERENCES trip,
    company_id bigint NOT NULL REFERENCES company,
    squares    int[] NOT NULL, -- no other trip of the company has one of them
    meters     bigint NOT NULL, -- in them
    lines      text[] NOT NULL -- for the picture, see routing.Encode
);
CREATE INDEX driven_road_company ON driven_road (company_id);
