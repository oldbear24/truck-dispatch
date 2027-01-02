-- Ferries. A way over the sea is one road like any other, with the sea somewhere in the middle. The driving time stands
-- still there. Worlds in which no city behind the sea is open have no such road.
LOCK TABLE trip, freight, dispatcher, route_cache, money_transaction, ledger_entry, car_quote;

-- Which ferry a road takes, from which of its ports, and the driving time until there. Null for all others.
ALTER TABLE route_cache ADD COLUMN sea jsonb;

-- Loads over the sea come on top of the usual ones of a city, like those for an event.
ALTER TABLE freight ADD COLUMN over_sea boolean NOT NULL DEFAULT false;

-- What the ferries of a trip cost.
ALTER TABLE trip ADD COLUMN ferry bigint NOT NULL DEFAULT 0 CHECK (ferry >= 0);
ALTER TABLE car_quote ADD COLUMN ferry bigint NOT NULL DEFAULT 0 CHECK (ferry >= 0);

-- Only if the player wants it, a dispatcher also takes loads over the sea.
ALTER TABLE dispatcher ADD COLUMN over_sea boolean NOT NULL DEFAULT false;

ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts', 'dispatcher', 'cancel_fees', 'service', 'fines', 'property', 'yard', 'yard_income', 'service_income',
        'lines', 'private', 'home', 'ferry'));
