#!/usr/bin/env bash
# Runs build.sh on two tiny made-up extracts, without any download. Checks that
# they are merged and that only motorways closed to everyone are reopened.
# Needs osmium.
set -euo pipefail
cd "$(dirname "$0")"

work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
export ROADS_DIR="$work/roads" TILES_DIR="$work/tiles" DOWNLOAD_DIR="$work/downloads"
export EXTRACTS="east germany/west" BBOX=0,0,1,1 MAXZOOM=1
mkdir -p "$ROADS_DIR" "$TILES_DIR" "$DOWNLOAD_DIR"
fail() { echo "FAILED: $1" >&2; exit 1; }

# The background map counts as finished, so only the roads are built.
touch "$TILES_DIR/region.pmtiles"
printf '%s' "$BBOX z$MAXZOOM" >"$TILES_DIR/region.pmtiles.settings"

extract() { osmium cat --no-progress -f pbf -o "$DOWNLOAD_DIR/$1.osm.pbf" -F opl -; }
extract east <<'OPL'
n1 v1 x14.1 y50.1
n2 v1 x14.2 y50.2
w10 v3 Thighway=motorway,access=no,ref=D8 Nn1,n2
w11 v1 Thighway=residential,access=no Nn1,n2
w12 v1 Tbuilding=yes Nn1,n2
OPL
extract germany_west <<'OPL'
n2 v1 x14.2 y50.2
n3 v1 x14.3 y50.3
w20 v1 Thighway=motorway,vehicle=no,motor_vehicle=no Nn2,n3
w21 v1 Thighway=motorway,hgv=no Nn2,n3
OPL

bash build.sh

ways=$(osmium cat --no-progress -f opl -o - "$ROADS_DIR/region.osm.pbf" | tr -d '\r' | sed -nE 's/^(w[0-9]+) .* T([^ ]*) .*/\1 \2/p')
want='w10 highway=motorway,ref=D8
w11 highway=residential,access=no
w20 highway=motorway
w21 highway=motorway,hgv=no'
[ "$ways" = "$want" ] || fail "unexpected roads:
$ways"
[ "$(cd "$ROADS_DIR" && echo *.pbf*)" = "region.osm.pbf region.osm.pbf.settings" ] || fail "files are left over in the roads folder"
[ -z "$(ls "$DOWNLOAD_DIR")" ] || fail "files are left over in the download folder"
echo "OK: the roads are merged and the motorways are open"
