-- The people on own trains, planes and boats. They have tables of their own with the same form as
-- those of truck drivers, so nothing about trucks has to know them. All of this stays empty without
-- OWN_LINES, and for everybody who only has hired people.

LOCK TABLE carrier, carrier_trip, money_transaction;

CREATE TABLE crew_member (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    role       text NOT NULL, -- the game rules know them
    name       text NOT NULL,
    age        int NOT NULL,
    face       int NOT NULL, -- the page draws it from this number
    home_city  text NOT NULL REFERENCES city,
    wage       int NOT NULL CHECK (wage > 0), -- per hour, in percent of the usual one of the job
    traits     text[] NOT NULL,
    hidden     text, -- one more, and secret until this person has finished some trips
    trips      int NOT NULL DEFAULT 0, -- finished
    carrier_id bigint REFERENCES carrier,
    seat       text, -- on it
    city_id    text REFERENCES city, -- where somebody without a carrier is, otherwise null
    ready_at   timestamptz NOT NULL, -- when the train is there, after the latest change
    worked_ms  bigint NOT NULL DEFAULT 0 CHECK (worked_ms >= 0), -- game time since the last rest
    free_at    timestamptz, -- when the last work was over. Null before the first one.
    lessons    int CHECK (lessons >= 0), -- trips as a pupil. Null for somebody with a licence.
    was_driver bigint REFERENCES driver, -- of a truck. This one can go back.
    left_at    timestamptz, -- does not work for the company any more, or drives a truck again
    CHECK (num_nonnulls(carrier_id, seat) <> 1),
    CHECK (num_nonnulls(carrier_id, city_id) = 1),
    CHECK (left_at IS NULL OR carrier_id IS NULL),
    UNIQUE (carrier_id, seat),
    UNIQUE (was_driver, role) -- so that nobody has to learn the same twice
);
CREATE INDEX crew_member_company ON crew_member (company_id) WHERE left_at IS NULL;

CREATE TABLE crew_applicant (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    role       text NOT NULL,
    name       text NOT NULL,
    age        int NOT NULL,
    face       int NOT NULL,
    home_city  text NOT NULL REFERENCES city,
    wage       int NOT NULL CHECK (wage > 0),
    words      text NOT NULL,
    traits     text[] NOT NULL, -- that the words tell
    hidden     text NOT NULL, -- secret
    until      timestamptz NOT NULL
);
CREATE INDEX crew_applicant_company ON crew_applicant (company_id);

-- Who works on a trip. Trips from before have no rows here: all of their people were hired.
CREATE TABLE carrier_trip_crew (
    trip_id   bigint NOT NULL REFERENCES carrier_trip,
    seat      text NOT NULL,
    member_id bigint REFERENCES crew_member, -- null for somebody who is hired for this trip
    price     bigint NOT NULL CHECK (price >= 0), -- a part of the cost of the trip
    PRIMARY KEY (trip_id, seat)
);
CREATE INDEX carrier_trip_crew_member ON carrier_trip_crew (member_id) WHERE member_id IS NOT NULL;

-- What they write from the way.
CREATE TABLE crew_message (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    carrier_id bigint NOT NULL REFERENCES carrier,
    trip_id    bigint NOT NULL REFERENCES carrier_trip,
    member_id  bigint NOT NULL REFERENCES crew_member,
    kind       text NOT NULL,
    at         timestamptz NOT NULL,
    text       text NOT NULL,
    read_at    timestamptz
);
CREATE INDEX crew_message_company ON crew_message (company_id, id);

-- A boat without a second crew rests during the night.
ALTER TABLE carrier_trip
    ADD COLUMN at_anchor boolean NOT NULL DEFAULT false,
    ADD COLUMN stood_ms  bigint NOT NULL DEFAULT 0 CHECK (stood_ms >= 0); -- real time of these nights before the emergency

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair', 'inspection', 'barn',
        'carrier', 'line_trip', 'line_trip_back', 'line_emergency', 'hired_truck', 'line_order', 'line_fee',
        'school'));
