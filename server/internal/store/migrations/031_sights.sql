-- Eight beautiful places near cities, which only vans reach, and the postcards from there.

-- See 018. These are all tables that change or get a new reference, in the order in which a
-- trip takes them.
LOCK TABLE trip, incident, place, company, driver_message;

ALTER TABLE place
    DROP CONSTRAINT place_kind_check,
    ADD CONSTRAINT place_kind_check CHECK (kind IN ('port', 'rail', 'industrial', 'warehouse', 'market', 'town', 'customer', 'special'));

-- Somebody there needs something now and then. A row comes with the first road to the place.
CREATE TABLE sight (
    place_id text PRIMARY KEY REFERENCES place,
    next_at  timestamptz NOT NULL -- no other load before that
);

-- What a driver has written after the first delivery of a company to such a place. All of it
-- stays as it was then: the driver can leave, and the van can be painted or sold.
CREATE TABLE postcard (
    company_id  bigint NOT NULL REFERENCES company,
    place_id    text NOT NULL REFERENCES place,
    trip_id     bigint NOT NULL REFERENCES trip,
    at          timestamptz NOT NULL,
    driver_name text NOT NULL,
    driver_face int NOT NULL,
    model       text NOT NULL,
    look        jsonb NOT NULL,
    plate       jsonb, -- {"country", "text"}, every vehicle has one
    PRIMARY KEY (company_id, place_id)
);

-- The driver also sends a message, which is about no incident and never a question.
ALTER TABLE driver_message
    ALTER COLUMN incident_id DROP NOT NULL,
    ADD COLUMN postcard text REFERENCES place,
    ADD CONSTRAINT driver_message_is_about_one CHECK (num_nonnulls(incident_id, postcard) = 1);
