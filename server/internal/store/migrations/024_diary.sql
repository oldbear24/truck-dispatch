-- The diary of each vehicle comes from its trips. Only what everybody can see all the time
-- is stored: its badge for the distance, and the flags in its window.

-- See 018. A trip takes them in this order.
LOCK TABLE trip, truck;

-- The server fills them for vehicles from before when it starts, because a truck from a
-- very old world gets its place only then.
ALTER TABLE truck
    ADD COLUMN badge_at    timestamptz, -- when it got the highest one that it has. Which one follows from its meters.
    ADD COLUMN countries   text[] NOT NULL DEFAULT '{}', -- where it has been, in the order of the first visit
    ADD COLUMN shows_flags boolean NOT NULL DEFAULT false;
