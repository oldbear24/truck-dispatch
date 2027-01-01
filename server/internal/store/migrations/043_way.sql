-- What a train, a plane or a boat meets on its way. 042 has the crews.
ALTER TABLE carrier_trip
    ADD COLUMN mode  text NOT NULL DEFAULT 'usual', -- the choice of the player: a slot, a height or a pace
    ADD COLUMN stays jsonb NOT NULL DEFAULT '[]'; -- stops that were known before. They are a part of drive_ms.
