-- The diary of each vehicle comes from its trips. Only what everybody can see all the time
-- is stored: its badge for the distance, and the flags in its window.

-- See 018. A trip takes them in this order.
LOCK TABLE trip, truck;

ALTER TABLE truck
    ADD COLUMN badge_at    timestamptz, -- when it got the highest one that it has. Which one follows from its meters.
    ADD COLUMN countries   text[] NOT NULL DEFAULT '{}', -- where it has been, in the order of the first visit
    ADD COLUMN shows_flags boolean NOT NULL DEFAULT false;

WITH done AS (
    SELECT t.id, t.truck_id, t.arrives_at,
        (SELECT coalesce(sum(r.meters), 0) FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = t.id) + t.extra_meters AS meters
    FROM trip t WHERE t.state = 'done'
), way AS (SELECT truck_id, arrives_at, sum(meters) OVER (PARTITION BY truck_id ORDER BY arrives_at, id) AS so_far FROM done
), badge AS (
    SELECT k.id, (SELECT max(b.km) * 1000 FROM (VALUES (10000), (50000), (100000), (250000), (500000), (1000000)) b (km) WHERE b.km * 1000 <= k.meters) AS meters FROM truck k
)
UPDATE truck k SET badge_at = (SELECT min(w.arrives_at) FROM way w WHERE w.truck_id = k.id AND w.so_far >= b.meters)
FROM badge b WHERE b.id = k.id AND b.meters IS NOT NULL;

UPDATE truck k SET countries = ARRAY(
    SELECT c.country FROM trip t CROSS JOIN LATERAL (VALUES (t.from_city, t.departed_at), (t.to_city, t.arrives_at)) v (city, at) JOIN city c ON c.id = v.city
    WHERE t.truck_id = k.id AND t.state = 'done' GROUP BY c.country ORDER BY min(v.at), c.country);
