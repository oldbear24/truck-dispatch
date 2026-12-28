-- Trailers, loads that are too heavy, and the police that weighs trucks.

-- A trailer is behind a truck or stands in a city. It has no place there. One that
-- was sold or given back stays here for the reports of its trips.
CREATE TABLE trailer (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id   bigint NOT NULL REFERENCES company,
    number       int NOT NULL, -- within the company
    kind         text NOT NULL, -- the game rules know what it carries
    city_id      text REFERENCES city, -- where it stands
    truck_id     bigint UNIQUE REFERENCES truck, -- that pulls it, also in a city
    comes_with   bigint UNIQUE REFERENCES truck, -- the truck that it was sold or leased with, and leaves with
    is_inherited boolean NOT NULL,
    paid         bigint CHECK (paid > 0), -- null for one that the company has not bought alone
    since        timestamptz NOT NULL, -- when the company got it
    gone_at      timestamptz,
    UNIQUE (company_id, number),
    CONSTRAINT trailer_is_somewhere CHECK (num_nonnulls(city_id, truck_id) = CASE WHEN gone_at IS NULL THEN 1 ELSE 0 END)
);

-- Every truck had one all the time, only nobody has written it down. Vans have none.
INSERT INTO trailer (company_id, number, kind, truck_id, comes_with, is_inherited, since)
    SELECT company_id, row_number() OVER (PARTITION BY company_id ORDER BY number), 'curtain', id, id, is_inherited, since
    FROM truck WHERE type = 'truck' AND gone_at IS NULL ORDER BY company_id, number;

-- What a load needs. Everything from before goes on a normal trailer, whatever its
-- cargo is, so that all offers and booked loads work as they did. A van needs none.
ALTER TABLE freight ADD COLUMN trailer text NOT NULL DEFAULT 'curtain';

-- A next load can need another trailer. As long as it waits, nobody else can take
-- that one.
ALTER TABLE booking ADD COLUMN trailer_id bigint REFERENCES trailer; -- that the truck will take. Null if it keeps the one that it has.
CREATE UNIQUE INDEX booking_reserves ON booking (trailer_id) WHERE state = 'waiting';

ALTER TABLE trip
    ADD COLUMN trailer_id   bigint REFERENCES trailer, -- behind the truck. Null for none, for a van and for trips from before.
    ADD COLUMN left_trailer bigint REFERENCES trailer, -- that stayed in the city where the trip began
    ADD COLUMN fines        bigint NOT NULL DEFAULT 0 CHECK (fines >= 0);
UPDATE trip t SET trailer_id = r.id FROM trailer r WHERE r.truck_id = t.truck_id AND t.state = 'active';

-- A lease is for a vehicle or for a trailer.
ALTER TABLE lease
    DROP CONSTRAINT lease_pkey,
    ALTER COLUMN truck_id DROP NOT NULL,
    ADD COLUMN trailer_id bigint UNIQUE REFERENCES trailer,
    ADD CONSTRAINT lease_truck_id_key UNIQUE (truck_id),
    ADD CONSTRAINT lease_is_for_one CHECK (num_nonnulls(truck_id, trailer_id) = 1);
ALTER TABLE money_transaction ADD COLUMN trailer_id bigint REFERENCES trailer; -- that was bought, leased or sold

-- The police stops every truck that comes by. One that is too heavy waits until
-- another truck has taken the rest.
ALTER TABLE incident
    ADD COLUMN fine bigint NOT NULL DEFAULT 0 CHECK (fine >= 0),
    DROP CONSTRAINT incident_kind_check,
    ADD CONSTRAINT incident_kind_check CHECK (kind IN ('breakdown', 'trouble', 'check', 'too_heavy'));
ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts', 'dispatcher', 'cancel_fees', 'service', 'fines'));

-- For which special trailers a company has seen loads in a city.
ALTER TABLE city_visit ADD COLUMN trailers text[] NOT NULL DEFAULT '{}';

-- Grain and containers do not go on a normal trailer any more, and other cargo pays
-- more or less than they did. A city that sends them pays the rest so that a normal
-- load from there brings on average what it did. In two cities, there would be too
-- little to choose from without them, so they send one more kind.
CREATE FUNCTION pg_temp.average_pay(cargo text[]) RETURNS double precision LANGUAGE sql AS $$
    -- The first one is the most common, like in the game.
    SELECT sum(p.pay * (cardinality(cargo) - c.nr + 1)) / sum(cardinality(cargo) - c.nr + 1) FROM unnest(cargo) WITH ORDINALITY AS c (id, nr)
    JOIN (VALUES ('pallets', 1.00), ('beverages', 0.95), ('paper', 0.95), ('furniture', 1.00), ('food', 1.05), ('steel', 1.05), ('car_parts', 1.12),
        ('machinery', 1.20), ('parcels', 1.08), ('grain', 0.95), ('timber', 0.95), ('containers', 1.10)) AS p (id, pay) ON p.id = c.id
$$;
WITH after AS (
    SELECT city_id, sends || CASE WHEN city_id = 'rostock' AND 'paper' <> ALL (sends) THEN '{paper}'::text[]
        WHEN city_id = 'bremen' AND 'machinery' <> ALL (sends) THEN '{machinery}' ELSE '{}' END AS sends
    FROM city_character WHERE sends && '{grain,containers}'
), rest AS (SELECT city_id, sends, array_remove(array_remove(sends, 'grain'), 'containers') AS normal FROM after)
UPDATE city_character c SET sends = r.sends, pay = c.pay * pg_temp.average_pay(c.sends) / pg_temp.average_pay(r.normal)
FROM rest r WHERE r.city_id = c.city_id AND r.normal <> '{}';
DROP FUNCTION pg_temp.average_pay;
