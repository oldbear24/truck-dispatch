-- The weather of every region and game day, and events that concern everybody.

-- Days count from 0, the game day on which the world began. The date follows from
-- that, so it is not stored. The server deals the weather some days ahead, and
-- the forecasts with it. What a later day is really like is a secret, and so is
-- whether a forecast is right.
CREATE TABLE weather (
    day         int NOT NULL,
    region      text NOT NULL, -- the regions are in the code
    kind        text NOT NULL,
    temperature int NOT NULL,
    snow        double precision NOT NULL, -- on the ground. All amounts go from 0 to 1.
    snowfall    double precision NOT NULL,
    rain        double precision NOT NULL,
    fog         double precision NOT NULL,
    -- What the forecast says two days before, and what it says on the day before.
    early_kind        text NOT NULL,
    early_temperature int NOT NULL,
    late_kind         text NOT NULL,
    late_temperature  int NOT NULL,
    PRIMARY KEY (region, day)
);

-- Events like a drought. What they do is in the code. One without a number is a
-- secret: the server has planned it, and nobody may learn that it exists. The
-- number comes with the public warning, because a gap between two ids would show
-- that something is planned. Which state an event is in follows from the times.
-- One that starts and ends at the same time was called off after the warning.
CREATE TABLE world_event (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- never leaves the server
    kind      text NOT NULL,
    number    int UNIQUE, -- what players and admins know as its id
    -- The season for which the server decided, counted from 0. Without times, it
    -- decided that nothing happens. It is null if an admin started the event.
    season    int,
    cities    text[] NOT NULL DEFAULT '{}',
    warns_at  timestamptz,
    starts_at timestamptz,
    ends_at   timestamptz, -- then the region recovers
    over_at   timestamptz,
    goal      double precision, -- of all companies together, in tonnes
    is_end_known boolean NOT NULL DEFAULT false, -- to the admins, because one of them chose it
    UNIQUE (kind, season),
    CHECK (warns_at <= starts_at AND starts_at <= ends_at AND ends_at <= over_at),
    CHECK (num_nulls(warns_at, starts_at, ends_at, over_at) IN (0, 4)),
    CHECK (number IS NULL OR warns_at IS NOT NULL AND goal IS NOT NULL)
);

-- Freight that helps in an event. All other freight has none.
ALTER TABLE freight ADD COLUMN event_id bigint REFERENCES world_event;
CREATE INDEX freight_event ON freight (event_id) WHERE event_id IS NOT NULL;
