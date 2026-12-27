#!/usr/bin/env bash
# Starts a company, delivers freight from Hamburg to Kiel through a running
# compose setup, and a booked load back to Hamburg right after it. Restarts the
# game server on the way, and checks the payments.
set -euo pipefail

url=http://localhost:8080
key=5b1c3c1e-0000-4000-8000-000000000001
cookies=$(mktemp)
fail() { echo "FAILED: $1" >&2; exit 1; }
post() { curl -sS --fail-with-body -b "$cookies" -c "$cookies" -H 'Content-Type: application/json' -d "$2" "$url$1"; }
query() { docker compose exec -T db psql -U game -d game -Atc "$1"; }
get() { curl -fsS -b "$cookies" "$url$1"; }

curl -fsS "$url/" | grep -q '<div id="root">' || fail "web client is not served"
[ "$(curl -s -o /dev/null -w '%{http_code}' -r 0-6 "$url/tiles/region.pmtiles")" = 206 ] || fail "map does not answer range requests"
[ "$(curl -fsS -r 0-6 "$url/tiles/region.pmtiles")" = PMTiles ] || fail "map file is not valid"

post /api/signup '{"username":"smoke","password":"smoke-test-only","company":"Smoke Test","homeCity":"hamburg"}' || fail "sign-up"
truck=$(query 'SELECT id FROM truck')

# The market opens as soon as the route planner answers.
for _ in $(seq 60); do
  offers=$(get /api/market | jq '[.[] | select(.from == "hamburg")] | length')
  [ "$offers" -gt 0 ] && break
  sleep 1
done
echo "$offers offers in Hamburg"
[ "$offers" -gt 0 ] || fail "no freight on the market"

# Fixed offers, because the market is random. The truck starts somewhere in
# Hamburg, so there can be a short drive to the container port first.
offer() { query "INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
  SELECT a.city_id, b.city_id, a.id, b.id, 'containers', 24, 60000, 95000, now() + interval '1 hour', now() + interval '1 day'
  FROM place a, place b WHERE a.id = '$1' AND b.id = '$2' RETURNING id" | head -n 1; }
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

back="\"truckId\":$truck,\"freightId\":$(offer kiel-ostuferhafen hamburg-altenwerder)"
next=$(post /api/quotes "{$back,\"next\":true}") || fail "quote for the next load: $next"
jq -e --argjson first "$(jq .arrivesAt <<<"$quote")" '.from == "kiel" and .departsAt >= $first and .profit > 0' <<<"$next" >/dev/null || fail "unexpected plan for the next load"
post /api/bookings "{$back,\"key\":\"${key%1}2\"}" >/dev/null || fail "booking"
post /api/bookings "{$back,\"key\":\"${key%1}2\"}" >/dev/null || fail "repeated booking must be harmless"

# A backup from before the start of the game exists, and a new one can be read back.
docker compose exec -T backup sh -c 'ls /backups/game-*.dump' || fail "no backup"
docker compose exec -T backup sh -c 'pg_dump -h db -U game -d game -Fc -f /tmp/now.dump && createdb -h db -U game restored && pg_restore -h db -U game -d restored /tmp/now.dump' || fail "backup cannot be restored"
[ "$(docker compose exec -T db psql -U game -d restored -Atc 'SELECT (SELECT count(*) FROM trip) + (SELECT count(*) FROM booking) + (SELECT count(*) FROM company)')" = 3 ] || fail "the restored world is not complete"

docker compose restart game
[ "$(query "SELECT state FROM trip")" = active ] || fail "the trip ended before the restart, so this proves nothing"
for _ in $(seq 100); do
  if [ "$(query "SELECT count(*) FROM trip WHERE state = 'done'")" = 2 ]; then
    [ "$(query 'SELECT city_id FROM truck')" = hamburg ] || fail "the truck is not back in Hamburg"
    [ "$(query "SELECT count(*) FROM game_event WHERE kind = 'segment_end' AND (done_at IS NULL OR attempts > 0)")" = 0 ] || fail "events are left over"
    get /api/me >/dev/null || fail "the session did not survive the restart"
    finance=$(get /api/finance)
    jq -c '[.balance, (.transactions[] | {kind, amount})]' <<<"$finance"
    jq -e --argjson profit "$(jq -s 'map(.profit) | add' <<<"$quote $next")" '.balance == 1000000 + $profit and (.transactions | length) == 5' <<<"$finance" >/dev/null ||
      fail "the trips were not paid as quoted"
    get /api/trips | jq -c '.[] | {from, to, profit, late}'
    echo "OK: both loads were delivered across a server restart and paid"
    exit 0
  fi
  sleep 1
done
fail "the truck never arrived"
