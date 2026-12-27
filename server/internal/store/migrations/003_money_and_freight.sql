-- Double-entry bookkeeping in euro cents. Money that a company gains is
-- positive on its cash account and negative on the account it came from, so
-- every transaction adds up to zero. Balances are sums and never stored.
CREATE TABLE money_transaction (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES company,
    at         timestamptz NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('capital', 'freight', 'trip_costs')),
    trip_id    bigint REFERENCES trip,
    UNIQUE (trip_id, kind) -- a trip is paid and charged once
);
CREATE INDEX money_transaction_company ON money_transaction (company_id, id);

CREATE TABLE ledger_entry (
    transaction_id bigint NOT NULL REFERENCES money_transaction,
    account        text NOT NULL CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep')),
    amount         bigint NOT NULL,
    PRIMARY KEY (transaction_id, account)
);

CREATE FUNCTION ledger_must_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT sum(amount) FROM ledger_entry WHERE transaction_id = NEW.transaction_id) <> 0 THEN
        RAISE EXCEPTION 'money transaction % does not add up to zero', NEW.transaction_id;
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_balance AFTER INSERT OR UPDATE ON ledger_entry
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_must_balance();

-- Companies from version 0.2.0 get the same start as new ones.
WITH t AS (
    INSERT INTO money_transaction (company_id, at, kind) SELECT id, now(), 'capital' FROM company RETURNING id
)
INSERT INTO ledger_entry SELECT t.id, e.account, e.amount
FROM t, (VALUES ('cash', 1000000), ('capital', -1000000)) AS e (account, amount);

CREATE TABLE freight (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    from_city  text NOT NULL REFERENCES city,
    to_city    text NOT NULL REFERENCES city,
    cargo      text NOT NULL,
    tonnes     int NOT NULL,
    reward     bigint NOT NULL CHECK (reward > 0),
    meters     bigint NOT NULL,
    expires_at timestamptz NOT NULL, -- leaves the market if nobody takes it
    due_at     timestamptz NOT NULL, -- latest delivery that is paid in full
    company_id bigint REFERENCES company -- null while it is on the market
);
CREATE INDEX freight_market ON freight (from_city, expires_at) WHERE company_id IS NULL;

ALTER TABLE trip
    ADD COLUMN freight_id bigint UNIQUE REFERENCES freight,
    ADD COLUMN fuel   bigint NOT NULL DEFAULT 0,
    ADD COLUMN tolls  bigint NOT NULL DEFAULT 0,
    ADD COLUMN wages  bigint NOT NULL DEFAULT 0,
    ADD COLUMN upkeep bigint NOT NULL DEFAULT 0;
