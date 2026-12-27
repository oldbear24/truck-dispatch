#!/usr/bin/env bash
# Starts a company, drives one real trip from Hamburg to Kiel through a running
# compose setup, and restarts the game server on the way.
set -euo pipefail

url=http://localhost:8080
key=5b1c3c1e-0000-4000-8000-000000000001
cookies=$(mktemp)
fail() { echo "FAILED: $1" >&2; exit 1; }
post() { curl -sS --fail-with-body -b "$cookies" -c "$cookies" -H 'Content-Type: application/json' -d "$2" "$url$1"; }
query() { docker compose exec -T db psql -U game -d game -Atc "$1"; }

curl -fsS "$url/" | grep -q '<div id="root">' || fail "web client is not served"
[ "$(curl -s -o /dev/null -w '%{http_code}' -r 0-6 "$url/tiles/region.pmtiles")" = 206 ] || fail "map does not answer range requests"
[ "$(curl -fsS -r 0-6 "$url/tiles/region.pmtiles")" = PMTiles ] || fail "map file is not valid"

post /api/signup '{"username":"smoke","password":"smoke-test-only","company":"Smoke Test","homeCity":"hamburg"}' || fail "sign-up"
truck=$(query 'SELECT id FROM truck')

quote=$(post /api/quotes "{\"truckId\":$truck,\"to\":\"kiel\"}") || fail "quote: $quote"
jq -c '{km: (.meters / 1000), stages: [.segments[].kind]}' <<<"$quote"
# About 95 km by motorway, across a state border and so across two map extracts.
jq -e '.meters > 80000 and .meters < 130000' <<<"$quote" >/dev/null || fail "unexpected distance"

curl -fsS -b "$cookies" "$url/api/routes/$(jq .routeId <<<"$quote")" >route.json
jq -c '{points: length, first: .[0], last: .[-1]}' route.json
jq -e 'length > 100 and ([.[][2]] | . == sort)' route.json >/dev/null || fail "route line is not usable"
rm route.json

post /api/trips "{\"truckId\":$truck,\"to\":\"kiel\",\"key\":\"$key\"}" >/dev/null || fail "dispatch"
post /api/trips "{\"truckId\":$truck,\"to\":\"kiel\",\"key\":\"$key\"}" >/dev/null || fail "repeated dispatch must be harmless"
[ "$(query 'SELECT count(*) FROM trip')" = 1 ] || fail "expected exactly one trip"

docker compose restart game
[ "$(query "SELECT state FROM trip")" = active ] || fail "the trip ended before the restart, so this proves nothing"
for _ in $(seq 60); do
  if [ "$(query 'SELECT city_id FROM truck')" = kiel ]; then
    [ "$(query "SELECT count(*) FROM game_event WHERE done_at IS NULL OR attempts > 0")" = 0 ] || fail "events are left over"
    curl -fsS -b "$cookies" "$url/api/me" >/dev/null || fail "the session did not survive the restart"
    echo "OK: the truck reached Kiel across a server restart"
    exit 0
  fi
  sleep 1
done
fail "the truck never arrived"
