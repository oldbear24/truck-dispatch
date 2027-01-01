-- Used trains, planes and boats: ads that everybody reads, and talks about the price. See 028 for trucks.

LOCK TABLE carrier, carrier_work, company;

CREATE TABLE used_carrier (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    seller     text NOT NULL, -- see sim.CarrierSellers and story.CarrierSellers
    line       text NOT NULL,
    model      text NOT NULL,
    years      int NOT NULL CHECK (years > 0),
    meters     bigint NOT NULL CHECK (meters > 0),
    stop       text NOT NULL,
    sign       text NOT NULL, -- stays on it when somebody buys it
    price      bigint NOT NULL CHECK (price > 0), -- cents
    look       jsonb NOT NULL,
    dirt       real NOT NULL, -- what one sees, from 0 to 1
    body       int NOT NULL,  -- the same in percent
    -- What nobody says, see used_ad. Only who has paid for the check or for the carrier may ever get a part of it.
    secret     jsonb NOT NULL,
    starts_at  timestamptz NOT NULL,
    ends_at    timestamptz NOT NULL CHECK (ends_at > starts_at),
    carrier_id bigint UNIQUE REFERENCES carrier -- who was quicker than all others, null for nobody
);
CREATE INDEX used_carrier_open ON used_carrier (ends_at) WHERE carrier_id IS NULL;

-- What one company knows and has said about an ad.
CREATE TABLE used_carrier_talk (
    ad_id      bigint NOT NULL REFERENCES used_carrier ON DELETE CASCADE,
    company_id bigint NOT NULL REFERENCES company,
    checked_at timestamptz,
    price      bigint CHECK (price > 0),
    state      text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'agreed', 'over')),
    offers     jsonb NOT NULL DEFAULT '[]',
    PRIMARY KEY (ad_id, company_id)
);
CREATE INDEX used_carrier_talk_company ON used_carrier_talk (company_id);

ALTER TABLE carrier
    ADD COLUMN before_meters bigint NOT NULL DEFAULT 0 CHECK (before_meters >= 0), -- its life before
    ADD COLUMN before_years  int NOT NULL DEFAULT 0 CHECK (before_years >= 0),
    ADD COLUMN defect        jsonb; -- what the seller has left out, until the first repair of that part

ALTER TABLE carrier_work
    DROP CONSTRAINT carrier_work_done_by_check,
    ADD CONSTRAINT carrier_work_done_by_check CHECK (done_by IN ('you', 'rule', 'emergency', 'before'));
