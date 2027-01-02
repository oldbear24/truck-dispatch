#!/usr/bin/env bash
# Asks a routes image for truck routes from one place in Prague, Wrocław, Erfurt,
# Košice, Innsbruck and Warsaw to every other place where trucks load and unload, and back,
# so that many roads lead from one part of the map to another. Finland lies behind the sea, so
# its places are asked for from Helsinki, and the others are not. Towns are only for vans, so
# they need a route for a van, and one from Prague or Helsinki is enough. It rejects
# detours: real roads are at most 1.9 times as long as a straight line, and a few
# kilometres more where a truck has to drive around a city. The customer of the
# training trip must live a few minutes from one of the other places in the same
# city. The beautiful places are for vans, too, and need the way there and back from their
# city. A great road, such as a tunnel, must lie on the way between its two places: the way
# through its middle is not longer.
set -euo pipefail
docker run -d --name routes "$1" >/dev/null
trap 'docker logs --tail 30 routes; docker rm -f routes >/dev/null' EXIT
for _ in $(seq 60); do docker exec routes curl -fsS -o /dev/null http://localhost:8002/status 2>/dev/null && break; sleep 1; done

places=$(grep -E '^[a-z-]+,[a-z]+,[a-z]+,[^,]+,[0-9.]+,[0-9.]+' server/internal/places/places.csv | tr -d '\r')
[ "$(wc -l <<<"$places")" -ge 300 ] || { echo "FAILED: list of places not found"; exit 1; }

finland=$(tr -d '\r' <server/internal/game/world.go | sed -nE 's/^\t\{City\{"([a-z]+)", "[^"]+", "FI",.*/\1/p' | paste -sd '|')
[ -n "$finland" ] || { echo "FAILED: no city in Finland found"; exit 1; }

# The same as in server/internal/routing/valhalla.go.
truck='"costing":"truck","costing_options":{"truck":{"height":4.0,"width":2.55,"length":16.5,"weight":40.0,"axle_load":11.5,"axle_count":5}}'
van='"costing":"auto","costing_options":{"auto":{"height":2.6,"width":2.1}}'

route() { # lon lat lon lat vehicle
  docker exec routes curl -fsS -d "{\"locations\":[{\"lon\":$1,\"lat\":$2,\"search_cutoff\":1000},{\"lon\":$3,\"lat\":$4,\"search_cutoff\":1000}],$5}" http://localhost:8002/route </dev/null
}

check() { # from lon lat to lon lat vehicle
  local most=1.9 east=71 # km for a degree to the east
  if [[ $1 == helsinki-* || $4 == helsinki-* ]]; then east=53; fi
  # The map knows real ferries. A van may take a small one over a river, but a truck never does, and nobody in Finland.
  local ship=false
  if [[ $7 == "$van" && $east == 71 && $1$4 != *ferry-* ]]; then ship=true; fi
  # The short road from Passau to Prague leads over two bridges near Vimperk that carry
  # only 20 and 22 t. So a 40 t truck drives by Regensburg and Plzeň, 380 to 410 km.
  case "$1 $4" in prague-*passau-* | passau-*prague-*) most=2.2 ;;
    # The short roads through the Tatras are not for 40 t. A truck takes the motorway to Rzeszów and the pass of
    # Barwinek, 370 to 400 km.
    kosice-*krakow-* | krakow-*kosice-*) most=2.3 ;; esac
  route "$2" "$3" "$5" "$6" "$7" |
    jq -er --arg way "$1 to $4" --argjson lon "[$2,$5]" --argjson lat "[$3,$6]" --argjson most $most --argjson east $east --argjson ship $ship '
      ([($lon[1] - $lon[0]) * $east, ($lat[1] - $lat[0]) * 111] | map(. * .) | add | sqrt) as $straight | .trip.summary |
      select($ship or (.has_ferry | not)) | select(.length > 0.9 * $straight and .length < $most * $straight + 20) | "\($way): \(.length | round) km, \(.time / 3600 * 10 | round / 10) h"' ||
    { echo "FAILED: no direct route from $1 to $4"; exit 1; }
}

for city in prague wroclaw erfurt kosice innsbruck warsaw helsinki; do
  if [ "$city" = helsinki ]; then there=$(grep -E ",($finland)," <<<"$places"); else there=$(grep -vE ",($finland)," <<<"$places"); fi
  IFS=, read -r start _ _ _ lon0 lat0 < <(grep "^$city-" <<<"$places")
  [ -n "$start" ] || { echo "FAILED: no place in $city"; exit 1; }
  while IFS=, read -r id _ kind _ lon lat; do
    [ "$id" = "$start" ] && continue
    vehicle=$truck
    if [ "$kind" = town ]; then
      [ "$city" = prague ] || [ "$city" = helsinki ] || continue
      vehicle=$van
    fi
    check "$start" "$lon0" "$lat0" "$id" "$lon" "$lat" "$vehicle"
    check "$id" "$lon" "$lat" "$start" "$lon0" "$lat0" "$vehicle"
  done <<<"$there"
done

# Trucks, vans and the small car must get away from each port of a ferry, and not by a real ship back over the sea.
ports=$(tr -d '\r' <server/internal/sim/ferries.go | sed -nE 's/^.*\{ID: "(ferry-[a-z-]+)", .*City: "([a-z]+)", .*Lon: ([0-9.]+), Lat: ([0-9.]+)\}.*/\1,\2,\3,\4/p')
[ "$(wc -l <<<"$ports")" -ge 2 ] || { echo "FAILED: ports of the ferries not found"; exit 1; }
while IFS=, read -r id city lon lat; do
  IFS=, read -r start _ _ _ lon0 lat0 < <(grep -E "^$city-[a-z-]+,$city,(industrial|warehouse)," <<<"$places")
  for vehicle in "$truck" "$van"; do
    check "$start" "$lon0" "$lat0" "$id" "$lon" "$lat" "$vehicle"
    check "$id" "$lon" "$lat" "$start" "$lon0" "$lat0" "$vehicle"
  done
done <<<"$ports"

sights=$(tr -d '\r' <server/internal/places/sights.go | sed -nE 's/^\t\{"([a-z-]+)", "([a-z]+)", "[^"]+", ([0-9.]+), ([0-9.]+), .*/\1,\2,\3,\4/p')
[ "$(wc -l <<<"$sights")" = 11 ] || { echo "FAILED: beautiful places not found"; exit 1; }
while IFS=, read -r id city lon lat; do
  IFS=, read -r start _ _ _ lon0 lat0 < <(grep "^$city-" <<<"$places")
  check "$start" "$lon0" "$lat0" "$id" "$lon" "$lat" "$van"
  check "$id" "$lon" "$lat" "$start" "$lon0" "$lat0" "$van"
done <<<"$sights"

great=$(tr -d '\r' <server/internal/places/great_roads.go | sed -nE 's/^\t\{"([a-z-]+)", .*\[\]Point\{\{[^}]*\}, \{[^}]*\}, \{([0-9.]+), ([0-9.]+)\}.*, "([a-z-]+)", "([a-z-]+)", "(truck|van)"\},$/\1,\2,\3,\4,\5,\6/p')
[ "$(wc -l <<<"$great")" -ge 18 ] || { echo "FAILED: great roads not found"; exit 1; }
position() { # of a place or a beautiful place
  grep "^$1," <<<"$places" | cut -d, -f5,6 || true
  grep "^$1," <<<"$sights" | cut -d, -f3,4 || true
}
while IFS=, read -r id lon lat from to vehicle; do
  IFS=, read -r lon1 lat1 < <(position "$from")
  IFS=, read -r lon2 lat2 < <(position "$to")
  usual=$(route "$lon1" "$lat1" "$lon2" "$lat2" "${!vehicle}" | jq '.trip.summary.length')
  through=$(docker exec routes curl -fsS -d "{\"locations\":[{\"lon\":$lon1,\"lat\":$lat1,\"search_cutoff\":1000},{\"lon\":$lon,\"lat\":$lat,\"type\":\"through\",\"radius\":40},{\"lon\":$lon2,\"lat\":$lat2,\"search_cutoff\":1000}],${!vehicle}}" http://localhost:8002/route </dev/null | jq '.trip.summary.length')
  echo "$id: $usual km from $from to $to, and $through km through its middle"
  jq -en --argjson a "$usual" --argjson b "$through" '$a > 0 and ($b - $a | fabs) < 0.05' >/dev/null || { echo "FAILED: the way does not lead there"; exit 1; }
done <<<"$great"

while IFS=, read -r id city _ _ lon lat; do
  best=999
  while IFS=, read -r _ _ _ _ lon1 lat1; do
    minutes=$(route "$lon1" "$lat1" "$lon" "$lat" "$truck" | jq '.trip.summary.time / 60 | ceil')
    [ "$minutes" -lt "$best" ] && best=$minutes
  done < <(grep "^$city-" <<<"$places" | grep -Ev ',(town|customer),')
  echo "$id: $best minutes from the next place"
  [ "$best" -le 8 ] || { echo "FAILED: too far for a training trip"; exit 1; }
done < <(grep ',customer,' <<<"$places")

# The game asks for a way around trouble on the road, see RouteAvoiding in the same
# file: here from Hamburg to Berlin, without the motorway near a rest area.
IFS=, read -r _ _ _ _ lon1 lat1 < <(grep '^hamburg-' <<<"$places" | head -1)
IFS=, read -r _ _ _ _ lon2 lat2 < <(grep '^berlin-' <<<"$places" | head -1)
IFS=, read -r _ _ _ _ _ _ _ lon lat < <(grep 'Stolpe Süd\|Stolpe Nord' server/internal/stops/stops.csv | head -1 | tr -d '\r')
ring=$(jq -cn --argjson x "$lon" --argjson y "$lat" '[[$x-0.01,$y-0.006],[$x+0.01,$y-0.006],[$x+0.01,$y+0.006],[$x-0.01,$y+0.006],[$x-0.01,$y-0.006]]')
usual=$(route "$lon1" "$lat1" "$lon2" "$lat2" "$truck" | jq '.trip.summary.length')
around=$(route "$lon1" "$lat1" "$lon2" "$lat2" "$truck,\"exclude_polygons\":[$ring]" | jq '.trip.summary.length')
echo "Hamburg to Berlin: $usual km, and $around km around the trouble"
jq -en --argjson a "$usual" --argjson b "$around" '$b > $a + 0.2 and $b < $a + 60' >/dev/null || { echo "FAILED: the route planner does not avoid trouble"; exit 1; }
docker stats --no-stream --format 'memory in use: {{.MemUsage}}' routes
