-- A load that a truck takes when its current trip ends. The plan and the costs
-- are not stored: they are worked out when it starts, because the arrival may
-- change until then.
CREATE TABLE booking (
    idempotency_key uuid PRIMARY KEY,
    truck_id        bigint NOT NULL REFERENCES truck,
    freight_id      bigint NOT NULL REFERENCES freight ON DELETE CASCADE, -- only unsold offers are deleted
    route_id        bigint NOT NULL REFERENCES route_cache, -- so that an arrival never needs the routing engine
    state           text NOT NULL CHECK (state IN ('waiting', 'started', 'cancelled')),
    booked_at       timestamptz NOT NULL
);
CREATE UNIQUE INDEX booking_one_per_truck ON booking (truck_id) WHERE state = 'waiting';
CREATE INDEX booking_freight ON booking (freight_id);

-- A trip that came from a booking has no key of its own.
ALTER TABLE trip ALTER COLUMN idempotency_key DROP NOT NULL;

-- For the list of finished trips.
CREATE INDEX trip_finished ON trip (truck_id, arrives_at) WHERE state = 'done';
