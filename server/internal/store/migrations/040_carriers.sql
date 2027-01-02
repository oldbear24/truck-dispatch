-- Each train, plane and boat of a company is one of its own: with a name, a sign, a look and a diary.
ALTER TABLE carrier
    ADD COLUMN name        text, -- null for "Train 1"
    ADD COLUMN sign        text, -- such as OK-NVT. Only the server gives them, see giveSigns.
    ADD COLUMN is_own_sign boolean NOT NULL DEFAULT false, -- the player has chosen it
    ADD COLUMN home        text, -- the stop where it was bought
    ADD COLUMN look        jsonb; -- null for the usual one
CREATE UNIQUE INDEX carrier_sign ON carrier (sign);
UPDATE carrier c SET home = coalesce((SELECT t.from_stop FROM carrier_trip t WHERE t.carrier_id = c.id ORDER BY t.id LIMIT 1), c.stop);
ALTER TABLE carrier ALTER COLUMN home SET NOT NULL;

-- What a trip was in the end. Null for those that are not over, and for old ones until the server has
-- worked them out.
ALTER TABLE carrier_trip
    ADD COLUMN meters   bigint, -- also of a way back
    ADD COLUMN moved_ms bigint, -- real time without any stay
    ADD COLUMN loads    int,
    ADD COLUMN freight  double precision; -- tonnes of the loads alone
