-- Trains, planes and boats that no dealer has: somebody finds one, and a company restores it step by step.
-- See 029 for trucks.
CREATE TABLE carrier_find (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id   bigint NOT NULL REFERENCES company,
    line         text NOT NULL,
    stop         text NOT NULL, -- where it goes, and stays until it drives
    price        bigint NOT NULL CHECK (price >= 0), -- cents
    heard_at     timestamptz NOT NULL,
    until        timestamptz NOT NULL, -- the owner waits
    bought_at    timestamptz, -- this and all below are null before somebody has bought it
    arrives_at   timestamptz,
    uncovered_at timestamptz,
    sign         text,
    done         text[] NOT NULL DEFAULT '{}', -- steps, see sim.FindSteps
    paid         bigint NOT NULL DEFAULT 0 CHECK (paid >= 0), -- cents for everything
    step         text, -- that somebody works on, between these two
    step_from    timestamptz,
    step_until   timestamptz,
    carrier_id   bigint UNIQUE REFERENCES carrier, -- when it drives again
    finished_at  timestamptz,
    CHECK (num_nonnulls(step, step_from, step_until) IN (0, 3)),
    CHECK (num_nonnulls(bought_at, arrives_at) IN (0, 2))
);
CREATE INDEX carrier_find_company ON carrier_find (company_id, heard_at);
