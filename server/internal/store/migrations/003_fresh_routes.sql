-- Routes from before version 0.2.1 avoided motorways. Trips on the road keep
-- theirs, new trips get a new route.
UPDATE route_cache SET vehicle_class = vehicle_class || '-0.2.0';
