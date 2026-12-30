-- Used trucks: ads that everybody reads, and talks about the price.

-- See 018. These are all tables that change or get a new reference, in the order in which a
-- trip takes them.
LOCK TABLE truck, plate, part_work, company, money_transaction;

CREATE TABLE used_ad (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    seller    text NOT NULL, -- see sim.SellerRules and story.Sellers
    model     text NOT NULL,
    years     int NOT NULL CHECK (years > 0),
    meters    bigint NOT NULL CHECK (meters > 0),
    city_id   text NOT NULL REFERENCES city,
    price     bigint NOT NULL CHECK (price > 0), -- cents
    look      jsonb NOT NULL,
    dirt      real NOT NULL, -- what one sees, from 0 to 1
    body      int NOT NULL,  -- the same in percent
    -- What nobody says: the condition of all parts, a hidden defect, and how low the price
    -- can go. Only who has paid for the check or for the vehicle may ever get a part of it.
    secret    jsonb NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at   timestamptz NOT NULL CHECK (ends_at > starts_at),
    truck_id  bigint UNIQUE REFERENCES truck -- who was quicker than all others, null for nobody
);
CREATE INDEX used_ad_open ON used_ad (ends_at) WHERE truck_id IS NULL;

-- What one company knows and has said about an ad.
CREATE TABLE used_talk (
    ad_id      bigint NOT NULL REFERENCES used_ad ON DELETE CASCADE,
    company_id bigint NOT NULL REFERENCES company,
    checked_at timestamptz, -- by a mechanic, null for not at all
    price      bigint CHECK (price > 0), -- what the seller wants now, null before the talk has begun
    state      text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'agreed', 'over')),
    offers     jsonb NOT NULL DEFAULT '[]', -- with the answers
    PRIMARY KEY (ad_id, company_id)
);
CREATE INDEX used_talk_company ON used_talk (company_id);

ALTER TABLE truck
    -- Its life before, for one that comes from an ad.
    ADD COLUMN before_meters bigint NOT NULL DEFAULT 0 CHECK (before_meters >= 0),
    ADD COLUMN before_years  int NOT NULL DEFAULT 0 CHECK (before_years >= 0),
    ADD COLUMN defect jsonb; -- what the seller has left out, until the first repair of that part

-- The plate of an ad stays on the vehicle when somebody buys it.
ALTER TABLE plate
    ADD COLUMN used_ad_id bigint UNIQUE REFERENCES used_ad ON DELETE CASCADE,
    DROP CONSTRAINT plate_check,
    ADD CONSTRAINT plate_check CHECK (num_nonnulls(truck_id, trailer_id, service_truck_id, used_ad_id) = 1);

ALTER TABLE part_work
    ADD COLUMN defect jsonb, -- that was gone with this work, so that it can come back with a trip that never was
    DROP CONSTRAINT part_work_done_by_check,
    ADD CONSTRAINT part_work_done_by_check CHECK (done_by IN ('you', 'rule', 'change', 'before'));

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair', 'inspection'));
