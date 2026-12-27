#!/usr/bin/env bash
# Prepares map data for one region:
#   $ROADS_DIR/region.osm.pbf   roads only, one merged file for Valhalla
#   $TILES_DIR/region.pmtiles   background map for the browser
# Finished steps are skipped until their settings change.
set -euo pipefail

: "${EXTRACTS:?space-separated Geofabrik extracts, for example \"czech-republic germany/sachsen\"}"
: "${BBOX:?west,south,east,north}"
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

build_roads() {
  local out="$ROADS_DIR/region.osm.pbf" extract dates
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

  # Valhalla reads every *.pbf in its folder, so the unfinished file must not
  # have that extension.
  osmium merge --no-progress --overwrite -f pbf -o "$out.part" "${parts[@]}"
  mv "$out.part" "$out"
  printf '%s' "$EXTRACTS" >"$out.settings"
  rm -f "${parts[@]}"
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

build_tiles() {
  local out="$TILES_DIR/region.pmtiles" planet
  if up_to_date "$out" "$BBOX z$MAXZOOM"; then
    echo "background map: up to date"
    return
  fi
  planet=$(newest_planet)
  echo "extracting background map from $planet"
  if ! go-pmtiles extract "$planet" "$out.part" --bbox="$BBOX" --maxzoom="$MAXZOOM" >"$DOWNLOAD_DIR/tiles.log" 2>&1; then
    tail -c 2000 "$DOWNLOAD_DIR/tiles.log" >&2
    return 1
  fi
  mv "$out.part" "$out"
  printf '%s' "$BBOX z$MAXZOOM" >"$out.settings"
  echo "background map: done"
}

build_tiles # first, because it is quick and the page needs it
build_roads
