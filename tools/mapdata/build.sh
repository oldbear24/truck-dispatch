#!/usr/bin/env bash
# Prepares map data for one region:
#   $ROADS_DIR/region.osm.pbf   roads only, one merged file for Valhalla
#   $TILES_DIR/region.pmtiles   background map for the browser
# Finished steps are skipped until their settings change.
set -euo pipefail

: "${EXTRACTS:?space-separated Geofabrik extracts, for example \"czech-republic germany/sachsen\"}"
: "${BBOX:?west,south,east,north, and more of them after a space}"
: "${MAXZOOM:=12}" # each extra level roughly doubles the size
: "${ROADS_DIR:?}" "${TILES_DIR:?}" "${DOWNLOAD_DIR:?}"
: "${KEEP_DOWNLOADS:=0}"

mkdir -p "$ROADS_DIR" "$TILES_DIR" "$DOWNLOAD_DIR"

up_to_date() { [ -f "$1" ] && [ "$(cat "$1.settings" 2>/dev/null)" = "$2" ]; }

fetch() {
  local url="https://download.geofabrik.de/europe/$1-latest.osm.pbf" want
  local file="$DOWNLOAD_DIR/${1//\//_}.osm.pbf"
  [ -f "$file" ] && return
  echo "downloading $1"
  curl -sSfL --retry 3 -o "$file.part" "$url"
  want=$(curl -sSfL --retry 3 "$url.md5" | cut -d' ' -f1)
  if [ "$(md5sum "$file.part" | cut -d' ' -f1)" != "$want" ]; then
    rm -f "$file.part"
    echo "checksum mismatch for $1, run again" >&2
    return 1
  fi
  mv "$file.part" "$file"
}

# Keeps what truck routing needs: roads, ferries, turn restrictions, road
# numbers and borders.
roads_only() {
  osmium tags-filter --no-progress --overwrite \
    -o "$DOWNLOAD_DIR/${1//\//_}.roads.pbf" "$DOWNLOAD_DIR/${1//\//_}.osm.pbf" \
    w/highway w/route=ferry,shuttle_train r/type=restriction,connectivity r/route=road r/boundary=administrative
}

# Reopens motorways that are marked as closed to everyone, for example where
# traffic is led through a parking area for border checks. Such closures are
# temporary, but the game keeps its routes for months.
reopen_motorways() { # in out
  local work
  work=$(mktemp -d)
  osmium tags-filter --no-progress -R -f opl -o "$work/motorways.opl" "$1" w/highway=motorway
  # One way per line: w<id> v<version> ... T<tag>=<value>,... N<nodes>
  grep -E '[T,](access|vehicle|motor_vehicle)=no[, ]' "$work/motorways.opl" |
    awk '{
      $2 = "v" (substr($2, 2) + 1)
      for (i = 3; i <= NF; i++) if ($i ~ /^T/) {
        n = split(substr($i, 2), tag, ","); kept = ""
        for (j = 1; j <= n; j++)
          if (tag[j] !~ /^(access|vehicle|motor_vehicle)=no$/) kept = kept (kept == "" ? "" : ",") tag[j]
        $i = "T" kept
      }
      print
    }' >"$work/reopened.opl" || true
  echo "reopened $(wc -l <"$work/reopened.opl") pieces of motorway"
  osmium apply-changes --no-progress --overwrite -f pbf -o "$2" "$1" "$work/reopened.opl"
  rm -r "$work"
}

build_roads() {
  local out="$ROADS_DIR/region.osm.pbf" merged="$DOWNLOAD_DIR/merged.roads.pbf" extract dates
  if up_to_date "$out" "$EXTRACTS"; then
    echo "roads: up to date"
    return
  fi
  export -f fetch roads_only
  export DOWNLOAD_DIR
  # shellcheck disable=SC2086 # the list is split on purpose
  printf '%s\n' $EXTRACTS | xargs -P 2 -I{} bash -euo pipefail -c 'fetch "$1"' _ {}
  # shellcheck disable=SC2086
  printf '%s\n' $EXTRACTS | xargs -P 2 -I{} bash -euo pipefail -c 'roads_only "$1"' _ {}

  local parts=()
  for extract in $EXTRACTS; do parts+=("$DOWNLOAD_DIR/${extract//\//_}.roads.pbf"); done

  # Extracts from different days can disagree where they meet.
  dates=$(for extract in $EXTRACTS; do
    osmium fileinfo -g header.option.osmosis_replication_timestamp "$DOWNLOAD_DIR/${extract//\//_}.osm.pbf"
  done | sort -u)
  if [ "$(wc -l <<<"$dates")" -ne 1 ]; then
    echo "warning: the extracts have different dates: ${dates//$'\n'/, }" >&2
  fi

  # osmium detects the format of its input from the file ending. Valhalla reads
  # every *.pbf in its folder, so the unfinished files must not look like that
  # there.
  osmium merge --no-progress --overwrite -o "$merged" "${parts[@]}"
  reopen_motorways "$merged" "$out.part"
  mv "$out.part" "$out"
  printf '%s' "$EXTRACTS" >"$out.settings"
  rm -f "$merged" "${parts[@]}"
  if [ "$KEEP_DOWNLOADS" != 1 ]; then
    for extract in $EXTRACTS; do rm -f "$DOWNLOAD_DIR/${extract//\//_}.osm.pbf"; done
  fi
  echo "roads: done"
}

# Protomaps publishes one planet file per day and deletes old ones.
newest_planet() {
  local days url
  for days in 1 2 3 4 5 6 7; do
    url="https://build.protomaps.com/$(date -u -d "-$days day" +%Y%m%d).pmtiles"
    if curl -sfI --retry 2 -o /dev/null "$url"; then
      echo "$url"
      return
    fi
  done
  echo "no recent Protomaps build found" >&2
  return 1
}

# The area of the background map for go-pmtiles: all boxes as one GeoJSON shape.
area() {
  local box w s e n shapes=()
  for box in $BBOX; do
    IFS=, read -r w s e n <<<"$box"
    shapes+=("[[[$w,$s],[$e,$s],[$e,$n],[$w,$n],[$w,$s]]]")
  done
  (IFS=,; printf '{"type":"MultiPolygon","coordinates":[%s]}\n' "${shapes[*]}")
}

build_tiles() {
  local out="$TILES_DIR/region.pmtiles" planet
  if up_to_date "$out" "$BBOX z$MAXZOOM"; then
    echo "background map: up to date"
    return
  fi
  planet=$(newest_planet)
  echo "extracting background map from $planet"
  area >"$DOWNLOAD_DIR/area.json"
  if ! go-pmtiles extract "$planet" "$out.part" --region="$DOWNLOAD_DIR/area.json" --maxzoom="$MAXZOOM" >"$DOWNLOAD_DIR/tiles.log" 2>&1; then
    tail -c 2000 "$DOWNLOAD_DIR/tiles.log" >&2
    return 1
  fi
  mv "$out.part" "$out"
  printf '%s' "$BBOX z$MAXZOOM" >"$out.settings"
  echo "background map: done"
}

build_tiles # first, because it is quick and the page needs it
build_roads
