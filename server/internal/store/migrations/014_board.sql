-- The board with two next loads for each vehicle, and a dispatcher who books.

ALTER TABLE booking
    ADD COLUMN seq           int NOT NULL DEFAULT 1 CHECK (seq IN (1, 2)), -- in the plan of the vehicle, while it waits
    ADD COLUMN fee           bigint NOT NULL DEFAULT 0 CHECK (fee >= 0), -- for cancelling. What was booked before stays free.
    ADD COLUMN by_dispatcher boolean NOT NULL DEFAULT false;
DROP INDEX booking_one_per_truck;
CREATE UNIQUE INDEX booking_in_plan ON booking (truck_id, seq) WHERE state = 'waiting';

ALTER TABLE trip
    ADD COLUMN by_dispatcher boolean NOT NULL DEFAULT false,
    ADD COLUMN dispatcher    bigint NOT NULL DEFAULT 0 CHECK (dispatcher >= 0); -- what the dispatcher gets for it

-- One for each company. The row stays when somebody leaves, so that the rules
-- are still there for the next one.
CREATE TABLE dispatcher (
    company_id   bigint PRIMARY KEY REFERENCES company,
    name         text NOT NULL,
    age          int NOT NULL,
    face         int NOT NULL, -- the page draws it from this number
    hired_at     timestamptz NOT NULL,
    left_at      timestamptz,
    next_at      timestamptz NOT NULL, -- of the next wage
    look_at      timestamptz NOT NULL, -- when they look at all trucks again
    is_unpaid    boolean NOT NULL DEFAULT false, -- and does not work until the company has the money
    min_per_km   bigint NOT NULL CHECK (min_per_km >= 0), -- cents
    max_empty_km bigint NOT NULL CHECK (max_empty_km >= 0)
);

ALTER TABLE truck
    ADD COLUMN is_planned      boolean NOT NULL DEFAULT false, -- by the dispatcher
    ADD COLUMN hands_off_until timestamptz, -- the player wants to plan this one until then
    ADD COLUMN plan_note       text CHECK (plan_note IN ('noLoad')); -- why the dispatcher has not booked anything

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee'));
ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction',
        'vehicles', 'lease', 'deposits', 'decoration', 'adverts', 'dispatcher', 'cancel_fees'));
