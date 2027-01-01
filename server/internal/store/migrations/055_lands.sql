-- Land of a company at the stops of the lines, and what it builds there. It is like a yard, and has its bill
-- together with the yards. Whoever changes a row of these two tables has the lock for the lines of the company
-- and the one for its yards.
LOCK TABLE company, money_transaction;

CREATE TABLE line_land (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id  bigint NOT NULL REFERENCES company,
    line        text NOT NULL,
    stop        text NOT NULL,
    size        text NOT NULL DEFAULT 'small' CHECK (size IN ('small', 'medium', 'large')),
    since       timestamptz NOT NULL,
    paid        bigint NOT NULL CHECK (paid >= 0), -- cents for the land, also for what is still to come
    grows_since timestamptz, -- both are null if it does not
    grows_until timestamptz,
    look        jsonb NOT NULL DEFAULT '{}',
    owned       jsonb NOT NULL DEFAULT '{}',
    earns       bigint NOT NULL DEFAULT 0 CHECK (earns >= 0), -- since the last bill, as in a yard
    costs       bigint NOT NULL DEFAULT 0 CHECK (costs >= 0),
    left_at     timestamptz,
    CHECK (num_nulls(grows_since, grows_until) IN (0, 2))
);
CREATE UNIQUE INDEX line_land_stop ON line_land (company_id, line, stop) WHERE left_at IS NULL;

CREATE TABLE line_building (
    land_id    bigint NOT NULL REFERENCES line_land,
    place      text NOT NULL CHECK (place IN ('crane', 'works') OR place ~ '^[1-9][0-9]?$'),
    kind       text NOT NULL CHECK (kind IN ('crane', 'store', 'works', 'office', 'tank')),
    level      int NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND 3), -- 0 until it is finished for the first time
    paid       bigint NOT NULL DEFAULT 0 CHECK (paid >= 0), -- for all finished levels
    site_since timestamptz, -- the next level is built between these two. All three are null if not.
    site_until timestamptz,
    site_paid  bigint CHECK (site_paid >= 0),
    PRIMARY KEY (land_id, place),
    CHECK (num_nulls(site_since, site_until, site_paid) IN (0, 3)),
    CHECK (level > 0 OR site_until IS NOT NULL),
    CHECK ((kind IN ('crane', 'works') OR place IN ('crane', 'works')) = (kind = place))
);

ALTER TABLE money_transaction ADD COLUMN land_id bigint REFERENCES line_land;
