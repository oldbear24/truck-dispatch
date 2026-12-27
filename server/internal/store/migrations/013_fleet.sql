-- Vehicles that companies buy, lease and sell, and the people who drive them.

-- The working hours belong to a driver, no longer to a vehicle.
CREATE TABLE driver (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    name       text NOT NULL,
    age        int NOT NULL,
    face       int NOT NULL, -- the page draws it from this number
    home_city  text NOT NULL REFERENCES city,
    is_owner   boolean NOT NULL, -- the player
    can_leave  boolean NOT NULL, -- false for those who are there from the start
    wage       int NOT NULL CHECK (wage > 0), -- per hour, in percent of the usual one
    traits     text[] NOT NULL,
    hidden     text, -- one more, and secret until the driver has finished some trips
    trips      int NOT NULL DEFAULT 0, -- finished
    hours      jsonb NOT NULL, -- used, as of hours_at
    hours_at   timestamptz NOT NULL,
    city_id    text REFERENCES city, -- where somebody without a vehicle is, otherwise null
    ready_at   timestamptz NOT NULL, -- when the train is there, after the latest change
    left_at    timestamptz, -- does not work for the company any more
    CHECK (can_leave OR left_at IS NULL)
);
CREATE INDEX driver_company ON driver (company_id) WHERE left_at IS NULL;
CREATE UNIQUE INDEX driver_one_owner ON driver (company_id) WHERE is_owner;

ALTER TABLE truck
    ADD COLUMN model        text, -- the game rules know what it costs
    ADD COLUMN look         jsonb NOT NULL DEFAULT '{}', -- what differs from the standard of the model
    ADD COLUMN driver_id    bigint UNIQUE REFERENCES driver, -- null while nobody drives it
    ADD COLUMN is_inherited boolean NOT NULL DEFAULT true, -- can never be sold, so that nobody gets stuck
    ADD COLUMN paid         bigint CHECK (paid > 0), -- null for one that was never bought
    ADD COLUMN since        timestamptz, -- when the company got it
    ADD COLUMN meters       bigint NOT NULL DEFAULT 0, -- driven for the company
    -- A vehicle that was sold or given back stays here for the reports of its
    -- trips. It stands nowhere, and nobody drives it.
    ADD COLUMN gone_at      timestamptz,
    ADD CONSTRAINT truck_gone_is_empty CHECK (gone_at IS NULL OR city_id IS NULL AND driver_id IS NULL),
    -- Until the end of this file: a truck from before there were places has none
    -- yet, as in 010.
    DROP CONSTRAINT truck_stands_at_a_place;

-- Everything from before is what grandfather left. The player drives the first
-- truck. A helper drives each other vehicle, with one of these names. Both have
-- the hours that their vehicle had, and earn as much as before.
ALTER TABLE driver ADD COLUMN drives bigint;
WITH seat AS (
    SELECT k.id, k.company_id, k.hours, k.hours_at, c.home_city,
        row_number() OVER (PARTITION BY k.company_id ORDER BY k.type <> 'truck', k.number) AS place
    FROM truck k JOIN company c ON c.id = k.company_id
), person (nr, name, age, face) AS (VALUES
    (0, 'Marek', 34, 1231), (1, 'Lenka', 41, 3370), (2, 'Otto', 58, 7715), (3, 'Hana', 29, 5042), (4, 'Radek', 47, 2809), (5, 'Silke', 36, 8126),
    (6, 'Milan', 52, 4497), (7, 'Greta', 31, 6658), (8, 'Pavel', 44, 9103), (9, 'Birgit', 49, 1984), (10, 'Sven', 27, 6031), (11, 'Tereza', 38, 254)
)
INSERT INTO driver (company_id, name, age, face, home_city, is_owner, can_leave, wage, traits, trips, hours, hours_at, ready_at, drives)
    SELECT s.company_id, CASE WHEN s.place = 1 THEN 'You' ELSE p.name END, CASE WHEN s.place = 1 THEN 30 ELSE p.age END, p.face, s.home_city,
        s.place = 1, false, 100, '{}', (SELECT count(*) FROM trip t WHERE t.truck_id = s.id AND t.state = 'done'), s.hours, s.hours_at, s.hours_at, s.id
    FROM seat s JOIN person p ON p.nr = (s.company_id + s.place) % 12 ORDER BY s.company_id, s.place;
UPDATE truck k SET driver_id = d.id, model = CASE k.type WHEN 'van' THEN 'flea' ELSE 'bozena' END,
        since = c.created_at,
        meters = (SELECT coalesce(sum(r.meters), 0) FROM trip t JOIN trip_leg l ON l.trip_id = t.id JOIN route_cache r ON r.id = l.route_id
            WHERE t.truck_id = k.id AND t.state = 'done')
    FROM driver d, company c WHERE d.drives = k.id AND c.id = k.company_id;

-- Who drove a trip. The driver gets the hours of it on arrival.
ALTER TABLE trip ADD COLUMN driver_id bigint REFERENCES driver;
UPDATE trip t SET driver_id = d.id FROM driver d WHERE d.drives = t.truck_id;
ALTER TABLE trip ADD CONSTRAINT trip_has_a_driver CHECK (driver_id IS NOT NULL OR state <> 'active');

ALTER TABLE driver DROP COLUMN drives;
ALTER TABLE truck
    ALTER COLUMN model SET NOT NULL,
    ALTER COLUMN since SET NOT NULL,
    ALTER COLUMN is_inherited DROP DEFAULT,
    DROP COLUMN hours,
    DROP COLUMN hours_at,
    ADD CONSTRAINT truck_stands_at_a_place CHECK ((place_id IS NULL) = (city_id IS NULL)) NOT VALID;

-- A leased vehicle belongs to the dealer. The terms stay as they were agreed. The
-- row goes when the vehicle goes back.
CREATE TABLE lease (
    truck_id bigint PRIMARY KEY REFERENCES truck,
    deposit  bigint NOT NULL CHECK (deposit >= 0),
    payment  bigint NOT NULL CHECK (payment > 0),
    days     int NOT NULL CHECK (days > 0), -- game days from one payment to the next
    next_at  timestamptz NOT NULL,
    missed   int NOT NULL DEFAULT 0 -- payments in a row that the company still owes
);

-- People who answered a job advert and wait for an answer.
CREATE TABLE applicant (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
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
CREATE INDEX applicant_company ON applicant (company_id);

-- Commands of players about vehicles and people that have been carried out, so
-- that a double click or a retry cannot do anything twice.
CREATE TABLE fleet_command (
    key        uuid PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    request    jsonb NOT NULL,
    result     bigint NOT NULL -- id of what it created, or 0
);

ALTER TABLE money_transaction
    ADD COLUMN truck_id bigint REFERENCES truck, -- of a vehicle that was bought, leased or decorated
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert')),
    DROP CONSTRAINT money_transaction_check,
    ADD CONSTRAINT money_transaction_check CHECK (kind <> 'correction' OR reason IS NOT NULL);
ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts'));
