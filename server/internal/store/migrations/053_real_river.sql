-- The boats stay on the Elbe now, and go through Magdeburg instead of through a flood channel and a canal. So their
-- way is shorter. And they keep some water free below their keel, which makes them carry less.

-- Each trip keeps the length of its way and the rule for its keel from the day on which it was planned. So its times,
-- its stops and its costs stay as they were. Null is the length that the way has today.
ALTER TABLE carrier_trip
    ADD COLUMN way_meters bigint CHECK (way_meters > 0),
    ADD COLUMN keel_cm    int NOT NULL DEFAULT 0 CHECK (keel_cm >= 0);
UPDATE carrier_trip t SET way_meters = 287468 FROM carrier c WHERE c.id = t.carrier_id AND c.line = 'river';
