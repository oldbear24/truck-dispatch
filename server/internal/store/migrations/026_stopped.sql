-- A player can stop a trip. Then the vehicle stands at a stop on the road, and not in a
-- city as until now.

-- See 018. A trip takes them in this order.
LOCK TABLE trip, truck, freight, trip_leg, route_cache, money_transaction;

ALTER TABLE truck
    ADD COLUMN at_stop jsonb, -- its name and position, the nearest city, and since when. Null in a city and on a trip.
    ADD COLUMN looks_later_until timestamptz, -- its company sees the loads of its goals only some time after it leaves, because it has stopped shortly after a departure
    ADD CHECK (at_stop IS NULL OR city_id IS NULL AND gone_at IS NULL);

-- A trip that is paused has its load on board and waits at a stop, until the player lets
-- it go on. It is over in no other way than before.
DROP INDEX trip_one_active_per_truck;
CREATE UNIQUE INDEX trip_one_active_per_truck ON trip (truck_id) WHERE state IN ('active', 'paused');
ALTER TABLE trip
    DROP CONSTRAINT trip_state_check,
    ADD CONSTRAINT trip_state_check CHECK (state IN ('active', 'paused', 'done', 'cancelled')),
    ADD COLUMN from_stop    jsonb,   -- where it began, for one from a stop on the road. from_city is the nearest one then.
    ADD COLUMN stopped      jsonb,   -- where and how the player has ended it before its goal
    ADD COLUMN gave_up      bigint UNIQUE REFERENCES freight, -- its load until the player gave that up
    ADD COLUMN penalty      bigint NOT NULL DEFAULT 0 CHECK (penalty >= 0), -- for that
    ADD COLUMN opens_market boolean NOT NULL DEFAULT true, -- the company sees the loads of its goal already
    ADD COLUMN market_at    timestamptz; -- when it sees them, for one that did not open them at once

ALTER TABLE trip_leg ADD COLUMN until_ms bigint CHECK (until_ms >= 0); -- the driving time where the trip has left it. Null at its end.

ALTER TABLE route_cache
    ADD COLUMN from_stop text, -- for a road that begins there. It has no from_place.
    DROP CONSTRAINT route_cache_check,
    ADD CONSTRAINT route_cache_check CHECK ((from_place IS NULL) = (to_place IS NULL) OR from_stop IS NOT NULL AND from_place IS NULL);
CREATE UNIQUE INDEX route_cache_from_stop ON route_cache (from_stop, to_place, vehicle_class) WHERE from_stop IS NOT NULL;

ALTER TABLE money_transaction
    DROP CONSTRAINT money_transaction_kind_check,
    ADD CONSTRAINT money_transaction_kind_check CHECK (kind IN ('capital', 'freight', 'trip_costs', 'correction',
        'vehicle', 'sale', 'lease', 'deposit', 'decoration', 'advert', 'dispatcher', 'cancel_fee', 'land', 'building', 'yard', 'service_job', 'plate', 'penalty'));
