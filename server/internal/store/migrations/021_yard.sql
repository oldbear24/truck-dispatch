-- Trouble anywhere on the road, and the player's own yard.

-- Trouble can stand between two stops that follow each other, at a share of the driving
-- time from the first to the second one. Every road that passes both, and needs about the
-- same time between them, meets it there. All of that is null if it stands right beside
-- the first one, as everything from before does. Then the village is that of the stop, too.
ALTER TABLE trouble
    ADD COLUMN next_stop_id text,
    ADD COLUMN share        double precision CHECK (share > 0 AND share < 1),
    ADD COLUMN between_ms   bigint CHECK (between_ms > 0),
    ADD COLUMN near         text,
    ADD CONSTRAINT trouble_between CHECK (num_nulls(next_stop_id, share, between_ms, near) IN (0, 4));
