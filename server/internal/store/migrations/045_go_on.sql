-- Hired trucks can go on by themselves with the loads that a train, a plane or a boat has brought, and
-- bring all loads of an order to the stop when somebody takes it.
ALTER TABLE carrier ADD COLUMN goes_on boolean NOT NULL DEFAULT false; -- the choice of the last trip. New ones begin with true.
ALTER TABLE carrier_trip ADD COLUMN goes_on boolean NOT NULL DEFAULT false;
ALTER TABLE line_order ADD COLUMN is_hired boolean NOT NULL DEFAULT false; -- when somebody took it, its trucks left at the same moment
ALTER TABLE line_load ADD COLUMN waits_for text CHECK (waits_for IN ('money')); -- a hired truck would have come. Only as long as nobody else fetches it.
