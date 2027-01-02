-- Ships on the open sea. Each column is only for them, so all other trips stay as they are.
ALTER TABLE carrier_trip
    ADD COLUMN way     text CHECK (way IN ('sheltered')), -- null for the usual way
    ADD COLUMN storm   text CHECK (storm IN ('wait', 'behind', 'slow')), -- what the company has chosen
    ADD COLUMN trouble text; -- the kind of its emergency, null for the one that its line has
