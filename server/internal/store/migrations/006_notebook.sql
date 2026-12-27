-- What a company's own trucks have seen: the offers in a city at the moment of
-- an arrival. Every visit is kept instead of a running total, so that the
-- notebook can later look at one season only.
CREATE TABLE city_visit (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    city_id    text NOT NULL REFERENCES city,
    trip_id    bigint REFERENCES trip, -- null for the home city when the company was founded
    at         timestamptz NOT NULL,
    cargo      text[] NOT NULL,   -- one entry for each offer
    per_km     bigint[] NOT NULL, -- the same offers, in cents per km
    CHECK (cardinality(cargo) = cardinality(per_km)),
    UNIQUE NULLS NOT DISTINCT (company_id, trip_id) -- an arrival counts once
);
CREATE INDEX city_visit_company ON city_visit (company_id, city_id);
