CREATE TABLE company (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name       text NOT NULL,
    home_city  text NOT NULL REFERENCES city,
    created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX company_name ON company (lower(name));

CREATE TABLE account (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username      text NOT NULL,
    password_hash text NOT NULL,
    company_id    bigint NOT NULL UNIQUE REFERENCES company,
    created_at    timestamptz NOT NULL
);
CREATE UNIQUE INDEX account_username ON account (lower(username));

CREATE TABLE session (
    token_hash bytea PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES account ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX session_account ON session (account_id);
CREATE INDEX session_expiry ON session (expires_at);

-- The two demo trucks of version 0.1.0 belong to nobody. From now on every
-- company starts with a truck of its own.
DELETE FROM game_event;
DELETE FROM trip_segment;
DELETE FROM trip;
DELETE FROM truck;
ALTER TABLE truck
    DROP COLUMN name,
    ADD COLUMN company_id bigint NOT NULL REFERENCES company,
    ADD COLUMN number int NOT NULL, -- counts up within the company
    ADD UNIQUE (company_id, number);
