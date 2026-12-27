#!/usr/bin/env bash
# Starts a company, delivers freight from Hamburg to Kiel through a running
# compose setup, restarts the game server on the way, and checks the payment.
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

# A fixed offer, because the market is random.
freight=$(query "INSERT INTO freight (from_city, to_city, cargo, tonnes, reward, meters, expires_at, due_at)
  VALUES ('hamburg', 'kiel', 'steel', 24, 50000, 95000, now() + interval '1 hour', now() + interval '1 day') RETURNING id" | head -n 1)
order="\"truckId\":$truck,\"freightId\":$freight"
quote=$(post /api/quotes "{$order}") || fail "quote: $quote"
jq -c '{income, costs, profit}' <<<"$quote"
jq -e '.income == 50000 and .profit == .income - ([.costs[]] | add) and .profit > 0' <<<"$quote" >/dev/null || fail "unexpected profit"
jq -c '{km: (.meters / 1000), stages: [.segments[].kind]}' <<<"$quote"
# About 95 km by motorway, across a state border and so across two map extracts.
jq -e '.meters > 80000 and .meters < 130000' <<<"$quote" >/dev/null || fail "unexpected distance"

curl -fsS -b "$cookies" "$url/api/routes/$(jq .routeId <<<"$quote")" >route.json
jq -c '{points: length, first: .[0], last: .[-1]}' route.json
jq -e 'length > 100 and ([.[][2]] | . == sort)' route.json >/dev/null || fail "route line is not usable"
rm route.json

post /api/trips "{$order,\"key\":\"$key\"}" >/dev/null || fail "dispatch"
post /api/trips "{$order,\"key\":\"$key\"}" >/dev/null || fail "repeated dispatch must be harmless"
[ "$(query 'SELECT count(*) FROM trip')" = 1 ] || fail "expected exactly one trip"

docker compose restart game
[ "$(query "SELECT state FROM trip")" = active ] || fail "the trip ended before the restart, so this proves nothing"
for _ in $(seq 60); do
  if [ "$(query 'SELECT city_id FROM truck')" = kiel ]; then
    [ "$(query "SELECT count(*) FROM game_event WHERE kind = 'segment_end' AND (done_at IS NULL OR attempts > 0)")" = 0 ] || fail "events are left over"
    get /api/me >/dev/null || fail "the session did not survive the restart"
    finance=$(get /api/finance)
    jq -c '[.balance, (.transactions[] | {kind, amount})]' <<<"$finance"
    jq -e --argjson profit "$(jq .profit <<<"$quote")" '.balance == 1000000 + $profit and (.transactions | length) == 3' <<<"$finance" >/dev/null ||
      fail "the trip was not paid as quoted"
    echo "OK: the freight reached Kiel across a server restart and was paid"
    exit 0
  fi
  sleep 1
done
fail "the truck never arrived"
