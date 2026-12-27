-- What the market of a city is really like. It is different in every world, so
-- the server deals the characters when it starts, and never changes one that is
-- there. They have a table of their own, so that no list of cities can show
-- them by mistake.
CREATE TABLE city_character (
    city_id text PRIMARY KEY REFERENCES city,
    sends   text[] NOT NULL CHECK (cardinality(sends) > 0), -- kinds of cargo, the most common first
    needs   text[] NOT NULL,
    loads   int NOT NULL CHECK (loads > 0),
    pay     double precision NOT NULL CHECK (pay > 0) -- relative to the usual rate
);
