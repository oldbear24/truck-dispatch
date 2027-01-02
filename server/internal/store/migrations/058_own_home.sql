-- The own home of the player, and the private money that he pays himself from the company. Everybody gets a small flat
-- as a present, in the city of the first yard. Nothing of a company changes until he chooses a wage.
LOCK TABLE company, money_transaction, ledger_entry;

CREATE TABLE home (
    company_id bigint PRIMARY KEY REFERENCES company,
    kind       text NOT NULL DEFAULT 'small_flat' CHECK (kind IN ('small_flat')),
    city_id    text NOT NULL REFERENCES city,
    house_id   text, -- its place on the map, see package houses. Null until the server has given it one.
    look       jsonb NOT NULL DEFAULT '{}', -- what stands in each place, see the catalogue
    owned      jsonb NOT NULL DEFAULT '{}', -- how many of each thing were bought for it, also those that are put away
    wage       bigint NOT NULL DEFAULT 0 CHECK (wage >= 0), -- cents with every bill
    chosen_at  timestamptz, -- when the player chose it
    next_at    timestamptz, -- the next bill
    waits      text CHECK (waits IN ('money', 'away')), -- why the last wage was not paid
    CHECK (wage > 0 AND num_nonnulls(chosen_at, next_at) = 2 OR wage = 0 AND num_nonnulls(chosen_at, next_at, waits) = 0)
);
INSERT INTO home (company_id, city_id) SELECT id, home_city FROM company;

-- Wages that lie ready since their bill. The money only moves when somebody looks in, and then the row goes away. So a
-- company that is alone has the same money as one without a wage.
CREATE TABLE home_wage (
    company_id bigint NOT NULL REFERENCES home,
    at         timestamptz NOT NULL, -- of the bill
    amount     bigint NOT NULL CHECK (amount > 0), -- as it was then
    PRIMARY KEY (company_id, at)
);

-- Private money is an account of its own. What it pays for goes to the account of the home.
ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts', 'dispatcher', 'cancel_fees', 'service', 'fines', 'property', 'yard', 'yard_income', 'service_income',
        'lines', 'private', 'home'));

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty', 'repair', 'inspection', 'barn',
        'carrier', 'line_trip', 'line_trip_back', 'line_emergency', 'hired_truck', 'line_order', 'line_fee',
        'school', 'line_payment', 'wagons', 'small_work', 'own_wage', 'home'));
