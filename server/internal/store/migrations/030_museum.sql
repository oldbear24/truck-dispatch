-- A museum in the yard, for vehicles that do not drive any more.

-- See 018. These are all tables that change or get a new reference, in the order in which a
-- trip takes them.
LOCK TABLE truck, yard, building;

ALTER TABLE building
    DROP CONSTRAINT building_kind_check,
    ADD CONSTRAINT building_kind_check CHECK (kind IN ('workshop', 'warehouse', 'office', 'fuel', 'wash', 'museum'));

-- A vehicle on a stand has no driver, no trailer and no trip. It still stands in the city of
-- the yard, so it can drive again as soon as its row is gone. That also happens when somebody
-- tears the building down.
CREATE TABLE museum_stand (
    yard_id  bigint NOT NULL,
    plot     int NOT NULL,
    stand    int NOT NULL CHECK (stand BETWEEN 1 AND 6), -- three below and three above
    truck_id bigint NOT NULL UNIQUE REFERENCES truck,
    since    timestamptz NOT NULL, -- on this stand
    PRIMARY KEY (yard_id, plot, stand),
    FOREIGN KEY (yard_id, plot) REFERENCES building (yard_id, plot) ON DELETE CASCADE
);
