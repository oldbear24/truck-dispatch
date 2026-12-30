-- A truck can fetch another trailer in another city, alone or on the way to a load.

-- See 018. A trip takes them in this order.
LOCK TABLE trip, truck, trailer, booking, route_cache;

-- The one that it takes on its way and not at the start. Nobody else can have it until
-- then. trailer_id is the one that is behind the truck at the departure.
ALTER TABLE trip ADD COLUMN fetches bigint REFERENCES trailer;
CREATE UNIQUE INDEX trip_fetches ON trip (fetches) WHERE state = 'active' AND fetches IS NOT NULL;

-- The road to the trailer in trailer_id, if the truck does not take that at the start.
ALTER TABLE booking ADD COLUMN fetch_id bigint REFERENCES route_cache;

-- A vehicle that stands can have something to do, too, and then it cannot leave before.
ALTER TABLE truck
    ADD COLUMN busy_with  text CHECK (busy_with IN ('trailer')),
    ADD COLUMN busy_until timestamptz,
    ADD CHECK ((busy_with IS NULL) = (busy_until IS NULL));
