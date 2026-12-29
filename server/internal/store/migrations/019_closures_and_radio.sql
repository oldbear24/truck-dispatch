-- Stops that are closed for some time, and what drivers hear on the radio.

-- Everybody may see these. A world from before has none at first. A trip notes the ones
-- that its driver knows of in its plan, with the moment when he heard of them.
CREATE TABLE closure (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    stop_id   text NOT NULL,
    reason    text NOT NULL,
    only_fuel boolean NOT NULL, -- one can still take a break there
    starts_at timestamptz NOT NULL,
    ends_at   timestamptz NOT NULL,
    by_admin  boolean NOT NULL DEFAULT false,
    opened_at timestamptz, -- by an admin, before its time
    CHECK (ends_at >= starts_at)
);
CREATE INDEX closure_end ON closure (ends_at);

-- Chance has to know every road that passes a stop, also if it is not right at the road.
CREATE INDEX route_stops ON route_cache USING gin (jsonb_path_query_array(stops, '$[*].id') jsonb_path_ops);
CREATE INDEX trip_segment_stop ON trip_segment (stop_id, starts_at) WHERE stop_id IS NOT NULL;

-- Which weight checks a company has heard of. Where a check stands is a secret for all
-- others, see checks.go.
CREATE TABLE radio (
    company_id bigint NOT NULL REFERENCES company,
    check_id   bigint NOT NULL REFERENCES trouble,
    -- The page needs a name for it. If these numbers followed each other, they would tell
    -- how much others have heard.
    public_id  bigint NOT NULL DEFAULT 1 + floor(random() * 9007199254740990),
    heard_at   timestamptz NOT NULL, -- the last warning
    by_own     boolean NOT NULL,     -- the last one came from one of its own drivers
    PRIMARY KEY (company_id, check_id)
);
CREATE INDEX radio_heard ON radio (company_id, heard_at);

-- A driver can hear of a check, ask what to do, and still be weighed there later.
ALTER TABLE incident
    ADD COLUMN closure_id bigint REFERENCES closure,
    DROP CONSTRAINT incident_kind_check,
    ADD CONSTRAINT incident_kind_check CHECK (kind IN ('breakdown', 'trouble', 'check', 'too_heavy', 'closed', 'radio')),
    DROP CONSTRAINT incident_trip_id_trouble_id_key,
    ADD CONSTRAINT incident_once UNIQUE (trip_id, trouble_id, kind),
    ADD CONSTRAINT incident_once_closed UNIQUE (trip_id, closure_id);

-- The part of a leg that a way around a check skips, as driving time. Others see the
-- truck there and not on the other road, which would tell them where the police stands.
-- Null for all other detours.
ALTER TABLE trip_detour
    ADD COLUMN skips_from_ms bigint,
    ADD COLUMN skips_to_ms   bigint;

-- What others saw of a trip before something secret changed it. They see that until the
-- truck stands still there, so that nobody notices when it happened.
ALTER TABLE trip ADD COLUMN cover jsonb;
