-- A player can look after a vehicle himself instead of paying for its maintenance with every
-- kilometre. Then its parts wear, and somebody has to replace them.

-- See 018. A trip takes them in this order.
LOCK TABLE trip, truck, company, money_transaction;

ALTER TABLE truck
    ADD COLUMN care text NOT NULL DEFAULT 'all' CHECK (care IN ('all', 'rules', 'self')),
    -- What it has gone through while its parts wore, see Strain. Only finished trips.
    ADD COLUMN worn_meters       bigint NOT NULL DEFAULT 0 CHECK (worn_meters >= 0),
    ADD COLUMN worn_meter_tonnes bigint NOT NULL DEFAULT 0 CHECK (worn_meter_tonnes >= 0),
    ADD COLUMN care_since timestamptz, -- when the player has gone back to the usual way. He can take that back until the next trip
    ADD COLUMN care_trip  bigint,      -- after this one, which was the last one then. 0 for none.
    ADD COLUMN repairs jsonb, -- what the player wants at the next departure, with the price that he has seen
    DROP CONSTRAINT truck_busy_with_check,
    ADD CONSTRAINT truck_busy_with_check CHECK (busy_with IN ('trailer', 'workshop'));

ALTER TABLE trip
    ADD COLUMN worn_meters       bigint NOT NULL DEFAULT 0 CHECK (worn_meters >= 0), -- what it does to the parts, 0 if they are paid with every kilometre
    ADD COLUMN worn_meter_tonnes bigint NOT NULL DEFAULT 0 CHECK (worn_meter_tonnes >= 0);

-- By which rule a company replaces parts, one for all vehicles that follow one.
CREATE TABLE care_rule (
    company_id bigint PRIMARY KEY REFERENCES company,
    below      int NOT NULL CHECK (below BETWEEN 30 AND 70), -- replaces a part in a worse condition
    own_only   boolean NOT NULL,
    up_to      bigint NOT NULL CHECK (up_to >= 0) -- cents at one departure
);

-- The service book, one row for each part. The latest one of a part says in which condition
-- it is: from then on, it has gone through the difference to what the vehicle has gone
-- through now.
CREATE TABLE part_work (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    truck_id   bigint NOT NULL REFERENCES truck ON DELETE CASCADE,
    part       text NOT NULL,
    at         timestamptz NOT NULL,
    meters     bigint NOT NULL, -- of the vehicle
    was        real NOT NULL, -- condition before that
    becomes    real NOT NULL, -- and after it, 100 for a new part
    is_cheap   boolean NOT NULL DEFAULT false,
    price      bigint NOT NULL DEFAULT 0 CHECK (price >= 0),
    city_id    text REFERENCES city, -- null when somebody else has taken care of it before
    shop       text CHECK (shop IN ('own', 'city')),
    done_by    text NOT NULL CHECK (done_by IN ('you', 'rule', 'change')),
    trip_id    bigint REFERENCES trip, -- at the beginning of this one, which pays for it
    worn_meters       bigint NOT NULL,
    worn_meter_tonnes bigint NOT NULL
);
CREATE INDEX part_work_truck ON part_work (truck_id, part, id);
CREATE INDEX part_work_trip ON part_work (trip_id) WHERE trip_id IS NOT NULL;

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair'));
