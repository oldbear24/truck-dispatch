#!/usr/bin/env bash
# Asks a routes image for truck routes from Prague to every start city.
set -euo pipefail
docker run -d --name routes "$1" >/dev/null
trap 'docker logs --tail 30 routes; docker rm -f routes >/dev/null' EXIT
for _ in $(seq 60); do docker exec routes curl -fsS -o /dev/null http://localhost:8002/status 2>/dev/null && break; sleep 1; done

cities=$(grep -oE '^\s*\{"[a-z]+", "[^"]+", "[A-Z]{2}", [0-9.]+, [0-9.]+\}' server/internal/game/world.go | tr -d ' \t{}"')
[ "$(wc -l <<<"$cities")" -ge 12 ] || { echo "FAILED: city list not found"; exit 1; }
while IFS=, read -r id _ _ lon lat; do
  [ "$id" = prague ] && continue
  body="{\"locations\":[{\"lon\":14.61,\"lat\":50.11},{\"lon\":$lon,\"lat\":$lat}],\"costing\":\"truck\",\"costing_options\":{\"truck\":{\"height\":4.0,\"width\":2.55,\"length\":16.5,\"weight\":40.0,\"axle_load\":11.5,\"axle_count\":5,\"top_speed\":85}}}"
  docker exec routes curl -fsS -d "$body" http://localhost:8002/route </dev/null |
    jq -er --arg id "$id" '.trip.summary | select(.length > 50 and .length < 1200) | "prague to \($id): \(.length | round) km, \(.time / 3600 * 10 | round / 10) h"' ||
    { echo "FAILED: no usable route to $id"; exit 1; }
done <<<"$cities"
docker stats --no-stream --format 'memory in use: {{.MemUsage}}' routes
