#!/usr/bin/env bash
# Starts a company, delivers freight from Hamburg to Kiel through a running
# compose setup, and a booked load back to Hamburg right after it. The van takes
# a small load at the same time. Restarts the game server on the way, and checks
# the payments and the letters.
set -euo pipefail

url=http://localhost:8080
key=5b1c3c1e-0000-4000-8000-000000000001
cookies=$(mktemp)
fail() { echo "FAILED: $1" >&2; exit 1; }
post() { curl -sS --fail-with-body -b "$cookies" -c "$cookies" -H 'Content-Type: application/json' -d "$2" "$url$1"; }
# Quiet, or an INSERT also prints how many rows it made.
query() { docker compose exec -T db psql -U game -d game -qAtc "$1"; }
get() { curl -fsS -b "$cookies" "$url$1"; }

curl -fsS "$url/" | grep -q '<div id="root">' || fail "web client is not served"
[ "$(curl -s -o /dev/null -w '%{http_code}' -r 0-6 "$url/tiles/region.pmtiles")" = 206 ] || fail "map does not answer range requests"
[ "$(curl -fsS -r 0-6 "$url/tiles/region.pmtiles")" = PMTiles ] || fail "map file is not valid"

post /api/signup '{"username":"smoke","password":"smoke-test-only","company":"Smoke Test","homeCity":"hamburg"}' || fail "sign-up"
truck=$(query "SELECT id FROM truck WHERE type = 'truck'")
van=$(query "SELECT id FROM truck WHERE type = 'van'")

# The market opens as soon as the route planner answers. There are loads for the
# truck and for the van, and the training trip of a new company.
for _ in $(seq 60); do
  offers=$(get /api/market | jq -c '[.[] | select(.from == "hamburg")] | [(map(select(.vehicle == "truck" and (.training | not))) | length), (map(select(.vehicle == "van")) | length), (map(select(.training)) | length)]')
  jq -e 'all(. > 0)' <<<"$offers" >/dev/null && break
  sleep 1
done
echo "offers in Hamburg for the truck, for the van, and for training: $offers"
jq -e 'all(. > 0)' <<<"$offers" >/dev/null || fail "something is missing on the market"
get /api/letters | jq -e 'length == 1 and .[0].id == "start" and (.[0].read | not)' >/dev/null || fail "the first letter has not arrived"
post /api/letters/start/read '{}' >/dev/null || fail "reading a letter"
get /api/outside | jq -e '(.regions | length) > 0 and all(.regions[]; .today.kind != "" and (.forecast | length) == 2)' >/dev/null || fail "there is no weather"
get /api/people | jq -e '(.drivers | length) == 2 and all(.drivers[]; .vehicleId != null)' >/dev/null || fail "somebody has no driver"
get /api/dealer | jq -e '(.models | length) > 0 and (.parts | length) > 0' >/dev/null || fail "the dealer has nothing to sell"

# Nothing may happen on the road by chance now. After a breakdown the driver waits
# half an hour for an answer, whatever the speed of the game is, and trouble that
# begins after the plan costs time and money. Trouble that is there already is part
# of the plan. A weight check takes ten minutes, which costs the wage, and nobody knows
# where it is. The tests of the server cover all of that.
query "UPDATE game_event SET run_at = run_at + interval '1 day' WHERE kind IN ('next_trouble', 'next_check', 'next_closure') AND done_at IS NULL"
query "UPDATE trouble SET ends_at = greatest(starts_at, now()) WHERE kind = 'weight_check' AND ends_at > now()"
query "CREATE FUNCTION no_breakdown() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'"
query "CREATE TRIGGER no_breakdown BEFORE INSERT ON game_event FOR EACH ROW WHEN (NEW.kind = 'break_down') EXECUTE FUNCTION no_breakdown()"

# Fixed offers, because the market is random. The truck starts somewhere in
# Hamburg, so there can be a short drive to the container port first.
offer() { query "INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
  SELECT a.city_id, b.city_id, a.id, b.id, 'containers', 24, 60000, 95000, now() + interval '1 hour', now() + interval '1 day'
  FROM place a, place b WHERE a.id = '$1' AND b.id = '$2' RETURNING id"; }
order="\"truckId\":$truck,\"freightId\":$(offer hamburg-altenwerder kiel-ostuferhafen)"
quote=$(post /api/quotes "{$order}") || fail "quote: $quote"
jq -c '{income, costs, profit}' <<<"$quote"
jq -e '.income == 60000 and .profit == .income - ([.costs[]] | add) and .profit > 0' <<<"$quote" >/dev/null || fail "unexpected profit"
jq -c '{km: (.meters / 1000), legs: [.legs[] | {fromPlace, toPlace, km: (.meters / 1000), loaded}], stages: [.segments[].kind]}' <<<"$quote"
# About 95 km by motorway, across a state border and so across two map extracts.
jq -e '.legs[-1] | .loaded and .meters > 80000 and .meters < 140000' <<<"$quote" >/dev/null || fail "unexpected distance"

curl -fsS -b "$cookies" "$url/api/routes/$(jq -r '.legs[-1].routeId' <<<"$quote")" >route.json
jq -c '{points: length, first: .[0], last: .[-1]}' route.json
jq -e 'length > 100 and ([.[][2]] | . == sort)' route.json >/dev/null || fail "route line is not usable"
rm route.json

post /api/trips "{$order,\"key\":\"$key\"}" >/dev/null || fail "dispatch"
post /api/trips "{$order,\"key\":\"$key\"}" >/dev/null || fail "repeated dispatch must be harmless"
[ "$(query 'SELECT count(*) FROM trip')" = 1 ] || fail "expected exactly one trip"

# A small load through the real streets, from where the van stands.
errand=$(query "INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, vehicle, handling_ms)
  SELECT 'hamburg', 'hamburg', k.place_id, p.id, 'bread', 0.35, 9000, 20000, now() + interval '1 hour', now() + interval '1 day', 'van', 1200000
  FROM truck k, place p WHERE k.id = $van AND p.city_id = 'hamburg' AND p.kind = 'town' ORDER BY p.id LIMIT 1 RETURNING id")
small=$(post /api/quotes "{\"truckId\":$van,\"freightId\":$errand}") || fail "quote for the van: $small"
jq -c '{profit, costs, km: (.meters / 1000)}' <<<"$small"
jq -e '.income == 9000 and .profit > 0 and .costs.tolls == 0 and .meters > 1000 and .meters < 120000' <<<"$small" >/dev/null || fail "unexpected plan for the van"
post /api/trips "{\"truckId\":$truck,\"freightId\":$errand,\"key\":\"${key%1}3\"}" >/dev/null 2>&1 && fail "the truck may not take a load for vans"
post /api/trips "{\"truckId\":$van,\"freightId\":$errand,\"key\":\"${key%1}3\"}" >/dev/null || fail "dispatch of the van"

back="\"truckId\":$truck,\"freightId\":$(offer kiel-ostuferhafen hamburg-altenwerder)"
next=$(post /api/quotes "{$back,\"next\":true}") || fail "quote for the next load: $next"
jq -e --argjson first "$(jq .arrivesAt <<<"$quote")" '.from == "kiel" and .departsAt >= $first and .profit > 0' <<<"$next" >/dev/null || fail "unexpected plan for the next load"
post /api/bookings "{$back,\"key\":\"${key%1}2\"}" >/dev/null || fail "booking"
post /api/bookings "{$back,\"key\":\"${key%1}2\"}" >/dev/null || fail "repeated booking must be harmless"

# A backup from before the start of the game exists, and a new one can be read back.
docker compose exec -T backup sh -c 'ls /backups/game-*.dump' || fail "no backup"
docker compose exec -T backup sh -c 'pg_dump -h db -U game -d game -Fc -f /tmp/now.dump && createdb -h db -U game restored && pg_restore -h db -U game -d restored /tmp/now.dump' || fail "backup cannot be restored"
[ "$(docker compose exec -T db psql -U game -d restored -Atc 'SELECT (SELECT count(*) FROM trip) + (SELECT count(*) FROM booking) + (SELECT count(*) FROM company)')" = 4 ] || fail "the restored world is not complete"

docker compose restart game
[ "$(query "SELECT state FROM trip WHERE truck_id = $truck")" = active ] || fail "the trip ended before the restart, so this proves nothing"
for _ in $(seq 100); do
  if [ "$(query "SELECT count(*) FROM trip WHERE state = 'done'")" = 3 ]; then
    [ "$(query "SELECT city_id FROM truck WHERE id = $truck")" = hamburg ] || fail "the truck is not back in Hamburg"
    [ "$(query "SELECT count(*) FROM game_event WHERE kind = 'segment_end' AND (done_at IS NULL OR attempts > 0)")" = 0 ] || fail "events are left over"
    get /api/me >/dev/null || fail "the session did not survive the restart"
    finance=$(get /api/finance)
    jq -c '[.balance, (.transactions[] | {kind, amount})]' <<<"$finance"
    jq -e --argjson profit "$(jq -s 'map(.profit) | add' <<<"$quote $next $small")" '.balance == 1000000 + $profit and (.transactions | length) == 7' <<<"$finance" >/dev/null ||
      fail "the trips were not paid as quoted"
    get /api/trips | jq -c '.[] | {from, to, profit, late}'
    get /api/letters | jq -e 'map({(.id): .read}) | add | .start == true and .first_city == false' >/dev/null || fail "the letters are not as expected"
    echo "OK: three loads were delivered across a server restart and paid, and the letters came"
    exit 0
  fi
  sleep 1
done
query "SELECT t.id, t.state, t.current_seq, t.departed_at, t.arrives_at, i.kind, i.cause, i.happened_at, i.hold_ms, i.choice FROM trip t LEFT JOIN incident i ON i.trip_id = t.id ORDER BY 1"
query "SELECT id, kind, run_at, done_at, attempts, last_error FROM game_event WHERE kind IN ('segment_end', 'break_down', 'trouble_hits', 'trouble_over') ORDER BY id"
fail "a vehicle never arrived"
