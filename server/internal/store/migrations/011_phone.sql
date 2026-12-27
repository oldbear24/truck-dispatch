-- Notifications with Web Push. The push services know the server by this key. A
-- new one would end the notifications on every device.
CREATE TABLE push_key (
    only_row    boolean PRIMARY KEY DEFAULT true CHECK (only_row),
    private_key bytea NOT NULL
);

-- What a player wants to be told. There is no row before the first yes.
CREATE TABLE push_setting (
    account_id bigint PRIMARY KEY REFERENCES account ON DELETE CASCADE,
    waiting    boolean NOT NULL, -- a truck has arrived and has no next load
    moving     boolean NOT NULL, -- a truck has arrived and goes on
    trouble    boolean NOT NULL, -- a delivery was late or lost money
    news       boolean NOT NULL, -- from the admins
    quiet      boolean NOT NULL,
    quiet_from int NOT NULL CHECK (quiet_from BETWEEN 0 AND 1439), -- in minutes of the player's day
    quiet_to   int NOT NULL CHECK (quiet_to BETWEEN 0 AND 1439),
    morning    boolean NOT NULL, -- one summary after the quiet hours, otherwise nothing
    time_zone  text NOT NULL
);

-- A device belongs to a session. So signing out, a new password and a lock end
-- its notifications, whatever part of the server does it.
CREATE TABLE push_device (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_hash bytea NOT NULL UNIQUE REFERENCES session ON DELETE CASCADE,
    endpoint     text NOT NULL UNIQUE, -- secret: who knows it can disturb the player
    public_key   bytea NOT NULL,
    auth         bytea NOT NULL,
    site         text NOT NULL, -- address of the game, which tells the push service whom to ask
    created_at   timestamptz NOT NULL,
    tested_at    timestamptz
);

-- What happened in quiet hours and waits for the morning.
CREATE TABLE push_held (
    account_id bigint NOT NULL REFERENCES push_setting ON DELETE CASCADE,
    at         timestamptz NOT NULL,
    trip_id    bigint REFERENCES trip ON DELETE CASCADE,
    news_id    bigint REFERENCES news ON DELETE CASCADE,
    CHECK (num_nonnulls(trip_id, news_id) = 1)
);
CREATE INDEX push_held_account ON push_held (account_id);

-- Messages on their way. A row goes when the push service has taken it.
CREATE TABLE push_message (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id  bigint NOT NULL REFERENCES push_device ON DELETE CASCADE,
    content    jsonb NOT NULL,
    urgent     boolean NOT NULL,
    expires_at timestamptz NOT NULL,
    try_at     timestamptz NOT NULL,
    attempts   int NOT NULL DEFAULT 0
);
CREATE INDEX push_message_device ON push_message (device_id);
CREATE INDEX push_message_due ON push_message (try_at);

-- Whether the notifications have looked at a finished trip or a message. What is
-- over already in an older world is no news any more.
ALTER TABLE trip ADD COLUMN told boolean NOT NULL DEFAULT true;
ALTER TABLE trip ALTER COLUMN told SET DEFAULT false;
UPDATE trip SET told = false WHERE state = 'active';
CREATE INDEX trip_untold ON trip (id) WHERE state = 'done' AND NOT told;
ALTER TABLE news ADD COLUMN told boolean NOT NULL DEFAULT true;
ALTER TABLE news ALTER COLUMN told SET DEFAULT false;
UPDATE news SET told = false WHERE starts_at > now();

-- When a player last had the game in front of them, and the last longer absence
-- until the player puts its summary away. Unknown for players from before this
-- version, and account.last_visit_at is too rough for it.
CREATE TABLE presence (
    account_id bigint PRIMARY KEY REFERENCES account ON DELETE CASCADE,
    seen_at    timestamptz NOT NULL,
    away_from  timestamptz,
    away_until timestamptz,
    CHECK ((away_from IS NULL) = (away_until IS NULL))
);
