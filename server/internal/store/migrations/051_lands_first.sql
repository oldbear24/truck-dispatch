-- A plane with a fire on board lands before all others. One of those that are not stored gives it its slot and takes
-- the next one, and so on until there is a gap. Only these have a row: the trip is the one for which they have made
-- room, and this is the cell that they had before.
ALTER TABLE line_slot ADD COLUMN moved_from bigint;
