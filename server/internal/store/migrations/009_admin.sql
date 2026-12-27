ALTER TABLE account
    -- Recovery codes let players set a new password without e-mail. Only a hash is
    -- stored. It is null for players who have not created a code yet.
    ADD COLUMN recovery_hash bytea,
    ADD COLUMN last_visit_at timestamptz, -- accurate to one hour, null if nobody knows
    ADD COLUMN locked_at     timestamptz,
    ADD COLUMN lock_reason   text, -- the player sees it at sign-in
    ADD CHECK ((locked_at IS NULL) = (lock_reason IS NULL));
-- Every visit extended the session, until 30 days later.
UPDATE account a SET last_visit_at = (SELECT max(s.expires_at) - interval '30 days' FROM session s WHERE s.account_id = a.id);

-- What admins did. The names are copies, because the log must stay as it is
-- whatever happens to accounts and companies later.
CREATE TABLE admin_log (
    id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at      timestamptz NOT NULL,
    admin   text NOT NULL,
    action  text NOT NULL,
    subject text NOT NULL, -- whom or what it was about
    before  jsonb,         -- null if there was nothing
    after   jsonb,         -- null if nothing is left
    reason  text NOT NULL, -- empty if there was none
    spoiler boolean NOT NULL, -- could tell something about the character of a city
    key     uuid UNIQUE    -- of the request, so that a double click does nothing twice
);
CREATE FUNCTION admin_log_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'the admin log can only be added to';
END $$;
CREATE TRIGGER admin_log_final BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_log
    FOR EACH STATEMENT EXECUTE FUNCTION admin_log_is_final();
ALTER TABLE admin_log ENABLE ALWAYS TRIGGER admin_log_final;

-- Corrections by an admin. The player reads the reason in the bank statement.
-- A world from version 0.2 got its first money a moment ago, in the same
-- transaction. PostgreSQL has to check that before it can change the table.
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction')),
    ADD COLUMN reason text,
    ADD CHECK ((kind = 'correction') = (reason IS NOT NULL));
ALTER TABLE ledger_entry
    DROP CONSTRAINT ledger_entry_account_check,
    ADD CONSTRAINT ledger_entry_account_check
        CHECK (account IN ('cash', 'capital', 'freight', 'fuel', 'tolls', 'wages', 'upkeep', 'correction'));

-- A cancelled trip never arrives. It is neither paid nor charged.
ALTER TABLE trip
    DROP CONSTRAINT trip_state_check,
    ADD CONSTRAINT trip_state_check CHECK (state IN ('active', 'done', 'cancelled'));

-- Prices that differ from those in the code. Without a row, the code decides.
CREATE TABLE price (
    name  text PRIMARY KEY,
    value bigint NOT NULL CHECK (value >= 0)
);

-- A booked trip costs what the player was told, also if prices change before it
-- starts. Until this version they never changed.
ALTER TABLE booking ADD COLUMN rates jsonb NOT NULL
    DEFAULT '{"litresPer100Km": 30, "fuelPerLitre": 150, "tollPerKm": 20, "wagePerHour": 1400, "upkeepPerKm": 5}';
ALTER TABLE booking ALTER COLUMN rates DROP DEFAULT;

-- Messages from the admins, for all players or for one company.
CREATE TABLE news (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint REFERENCES company, -- null is for everybody
    text       text NOT NULL,
    starts_at  timestamptz NOT NULL,
    ends_at    timestamptz, -- null stays until an admin removes it
    CHECK (ends_at > starts_at)
);
