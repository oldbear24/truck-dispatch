#!/usr/bin/env bash
# Asks a routes image for truck routes from one place in Prague to every other
# place where trucks load and unload, and back. Towns are only for vans, so they
# need a route for a van. It rejects detours: real roads are at most 1.7 times as
# long as a straight line, and a few kilometres more where a truck has to drive
# around a city.
set -euo pipefail
docker run -d --name routes "$1" >/dev/null
trap 'docker logs --tail 30 routes; docker rm -f routes >/dev/null' EXIT
for _ in $(seq 60); do docker exec routes curl -fsS -o /dev/null http://localhost:8002/status 2>/dev/null && break; sleep 1; done

places=$(grep -E '^[a-z-]+,[a-z]+,[a-z]+,[^,]+,[0-9.]+,[0-9.]+' server/internal/places/places.csv | tr -d '\r')
[ "$(wc -l <<<"$places")" -ge 36 ] || { echo "FAILED: list of places not found"; exit 1; }

# The same as in server/internal/routing/valhalla.go.
truck='"costing":"truck","costing_options":{"truck":{"height":4.0,"width":2.55,"length":16.5,"weight":40.0,"axle_load":11.5,"axle_count":5}}'
van='"costing":"auto","costing_options":{"auto":{"height":2.6,"width":2.1}}'

check() { # from lon lat to lon lat vehicle
  local body="{\"locations\":[{\"lon\":$2,\"lat\":$3},{\"lon\":$5,\"lat\":$6}],$7}"
  docker exec routes curl -fsS -d "$body" http://localhost:8002/route </dev/null |
    jq -er --arg way "$1 to $4" --argjson lon "[$2,$5]" --argjson lat "[$3,$6]" '
      ([($lon[1] - $lon[0]) * 71, ($lat[1] - $lat[0]) * 111] | map(. * .) | add | sqrt) as $straight | .trip.summary |
      select(.length > 0.9 * $straight and .length < 1.7 * $straight + 20) | "\($way): \(.length | round) km, \(.time / 3600 * 10 | round / 10) h"' ||
    { echo "FAILED: no direct route from $1 to $4"; exit 1; }
}

IFS=, read -r start _ _ _ lon0 lat0 <<<"$places"
while IFS=, read -r id _ kind _ lon lat; do
  [ "$id" = "$start" ] && continue
  vehicle=$truck
  [ "$kind" = town ] && vehicle=$van
  check "$start" "$lon0" "$lat0" "$id" "$lon" "$lat" "$vehicle"
  check "$id" "$lon" "$lat" "$start" "$lon0" "$lat0" "$vehicle"
done <<<"$places"
docker stats --no-stream --format 'memory in use: {{.MemUsage}}' routes
