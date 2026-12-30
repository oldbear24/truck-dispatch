-- Trouble anywhere on the road, and the player's own yard.

-- An older server should not run any more. If one does, it has to wait from here on, see
-- 018. These are all tables that change, first in the order in which a trip takes them.
LOCK TABLE trip, truck, booking, freight, trouble, dispatcher, company, money_transaction, ledger_entry;

-- Trouble can stand between two stops that follow each other, at a share of the driving
-- time from the first to the second one. Every road that passes both, and needs about the
-- same time between them, meets it there. All of that is null if it stands right beside
-- the first one, as everything from before does. Then the village is that of the stop, too.
ALTER TABLE trouble
    ADD COLUMN next_stop_id text,
    ADD COLUMN share        double precision CHECK (share > 0 AND share < 1),
    ADD COLUMN between_ms   bigint CHECK (between_ms > 0),
    ADD COLUMN near         text,
    ADD CONSTRAINT trouble_between CHECK (num_nulls(next_stop_id, share, between_ms, near) IN (0, 4));

-- The yards of companies. Everybody has a small one at home, for ever and for free. It
-- can grow, and there can be one in each other city. One that was given up stays here,
-- because the bank statement names it.
CREATE TABLE yard (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id  bigint NOT NULL REFERENCES company,
    city_id     text NOT NULL REFERENCES city,
    size        text NOT NULL DEFAULT 'small' CHECK (size IN ('small', 'medium', 'large')),
    is_home     boolean NOT NULL DEFAULT false,
    since       timestamptz NOT NULL,
    paid        bigint NOT NULL DEFAULT 0 CHECK (paid >= 0), -- cents for the land, also for what is still to come
    site_id     text, -- its place on the map, see package sites. Null until the server has given it one.
    shares_site boolean NOT NULL DEFAULT false, -- because the city had no free one when the company began
    moves       int NOT NULL DEFAULT 0,
    grows_since timestamptz, -- both are null if it does not
    grows_until timestamptz,
    look        jsonb NOT NULL DEFAULT '{}', -- what stands in each place, see the catalogue
    owned       jsonb NOT NULL DEFAULT '{}', -- how many of each thing were bought for it, also those that are put away
    -- What its buildings have earned and cost since the last bill. That is cents for a
    -- whole time between two bills, times milliseconds, so that nothing gets lost.
    earns       bigint NOT NULL DEFAULT 0 CHECK (earns >= 0),
    costs       bigint NOT NULL DEFAULT 0 CHECK (costs >= 0),
    -- The fuel station: what is in its tank, and what has been ordered. Both are what
    -- a vehicle pays for that burns it, so nobody has paid for it yet.
    tank_ml       bigint NOT NULL DEFAULT 0 CHECK (tank_ml >= 0),
    tank_value    bigint NOT NULL DEFAULT 0 CHECK (tank_value >= 0),
    ordered_ml    bigint CHECK (ordered_ml > 0), -- all three are null without an order
    ordered_value bigint CHECK (ordered_value >= 0),
    fuel_comes_at timestamptz,
    loads_at    timestamptz, -- when the customers of its warehouses have new loads. Null without one.
    is_resting  boolean NOT NULL DEFAULT false, -- nobody brings anything there until the player is back, or can pay
    left_at     timestamptz,
    CHECK (num_nulls(grows_since, grows_until) <> 1),
    CHECK (num_nulls(ordered_ml, ordered_value, fuel_comes_at) IN (0, 3)),
    CHECK (tank_ml > 0 OR tank_value = 0),
    CHECK (left_at IS NULL OR NOT is_home)
);
CREATE UNIQUE INDEX yard_in_a_city ON yard (company_id, city_id) WHERE left_at IS NULL;
CREATE UNIQUE INDEX yard_at_home ON yard (company_id) WHERE is_home;
CREATE UNIQUE INDEX yard_site ON yard (site_id) WHERE left_at IS NULL AND NOT shares_site;
CREATE INDEX yard_company ON yard (company_id);
CREATE SEQUENCE yard_news; -- the next number whenever something changes that everybody sees on the map

-- What stands on the plots of a yard, or is built there. A free plot has no row.
CREATE TABLE building (
    yard_id    bigint NOT NULL REFERENCES yard,
    plot       int NOT NULL CHECK (plot > 0),
    kind       text NOT NULL CHECK (kind IN ('workshop', 'warehouse', 'office', 'fuel', 'wash')),
    level      int NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND 3), -- 0 until it is finished for the first time
    paid       bigint NOT NULL DEFAULT 0 CHECK (paid >= 0), -- for all finished levels
    site_since timestamptz, -- the next level is built between these two. All three are null if not.
    site_until timestamptz,
    site_paid  bigint CHECK (site_paid >= 0),
    PRIMARY KEY (yard_id, plot),
    CHECK (num_nulls(site_since, site_until, site_paid) IN (0, 3)),
    CHECK (level > 0 OR site_until IS NOT NULL)
);

-- How each yard has become what it is, for a film much later. A yard begins at its "since"
-- as a small one without anything, and nothing here is ever changed or deleted. A look has a
-- row only if something was bought for it, so nobody can fill this by trying many.
CREATE TABLE yard_change (
    id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    yard_id bigint NOT NULL REFERENCES yard,
    at      timestamptz NOT NULL,
    what    text NOT NULL CHECK (what IN ('grows', 'grown', 'site', 'built', 'stopped', 'torn_down', 'look', 'moved', 'left')),
    plot    int,
    kind    text, -- of the building
    level   int,  -- that is built, was finished, or was there
    size    text, -- that the land gets
    look    jsonb,
    site_id text  -- where the yard was until then
);
CREATE INDEX yard_change_yard ON yard_change (yard_id, id);

-- One bill for all buildings of a company. There is no row before the first one is
-- finished, and none after the last one has gone.
CREATE TABLE yard_books (
    company_id bigint PRIMARY KEY REFERENCES company,
    counted_at timestamptz NOT NULL, -- until when everything is in the yards
    next_at    timestamptz NOT NULL, -- the next bill, or the next try to pay the last one
    active_at  timestamptz NOT NULL, -- when the player has done something here, which is also a sign of life
    is_asleep  boolean NOT NULL DEFAULT false -- because there was not enough money
);

INSERT INTO yard (company_id, city_id, is_home, since) SELECT id, home_city, true, created_at FROM company ORDER BY id;

-- What the buildings do for vehicles. The last service is that in a workshop of the
-- company, and its level then says how much it helps. Nobody may learn whether it did.
ALTER TABLE truck
    ADD COLUMN service_on      boolean NOT NULL DEFAULT true, -- the player wants one
    ADD COLUMN serviced_meters bigint, -- what the vehicle had driven then. Null if there was none.
    ADD COLUMN service_level   int CHECK (service_level BETWEEN 1 AND 3),
    ADD COLUMN shines_until    timestamptz, -- washed at home
    ADD COLUMN desk            int NOT NULL DEFAULT 1 CHECK (desk IN (1, 2)), -- which dispatcher plans it
    ADD CONSTRAINT truck_service CHECK (num_nulls(serviced_meters, service_level) <> 1);
ALTER TABLE booking
    ADD COLUMN service  boolean, -- whether the player wants one before this trip. Null lets the plan decide.
    ADD COLUMN per_load bigint CHECK (per_load >= 0); -- what the dispatcher gets who has booked it. Null is the usual amount.

-- A load of the customers of a warehouse. Nobody else may know about it.
ALTER TABLE freight ADD COLUMN own_for bigint REFERENCES company;
CREATE INDEX freight_own ON freight (own_for) WHERE own_for IS NOT NULL;

-- An office has room for a second one.
ALTER TABLE dispatcher
    ADD COLUMN desk int NOT NULL DEFAULT 1 CHECK (desk IN (1, 2)),
    DROP CONSTRAINT dispatcher_pkey,
    ADD PRIMARY KEY (company_id, desk);

ALTER TABLE money_transaction
    ADD COLUMN yard_id bigint REFERENCES yard, -- that was bought, or where something was built
    ADD COLUMN what    text, -- such as "Workshop, level 2"
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard'));
ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts', 'dispatcher', 'cancel_fees', 'service', 'fines', 'property', 'yard', 'yard_income'));
