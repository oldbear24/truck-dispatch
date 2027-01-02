#!/usr/bin/env bash
# Builds the two ready-made map images of one region, so that game servers
# need neither the memory nor the time to prepare map data themselves:
#   $IMAGE:$REGION-map      background map, copies itself into a volume
#   $IMAGE:$REGION-routes   Valhalla with the finished truck routing network
# Needs Docker and, for the default region, about 8 GB of memory.
set -euo pipefail
cd "$(dirname "$0")/../.."

: "${REGION:=central-europe-7}" # raise the number when old game versions must not get the new map
: "${EXTRACTS:=czech-republic germany/sachsen germany/brandenburg germany/sachsen-anhalt germany/mecklenburg-vorpommern germany/niedersachsen germany/schleswig-holstein germany/hamburg germany/thueringen poland/dolnoslaskie poland/lubuskie poland/zachodniopomorskie poland/opolskie poland/slaskie poland/kujawsko-pomorskie poland/lodzkie poland/lubelskie poland/malopolskie poland/mazowieckie poland/podkarpackie poland/podlaskie poland/pomorskie poland/swietokrzyskie poland/warminsko-mazurskie poland/wielkopolskie slovakia germany/bayern austria finland}"
# The countries on the mainland, the Baltic Sea with the way of the ferry, and Finland.
: "${BBOX:=8.5,46.3,24.3,55.1 11.5,55.1,24.3,59.4 19,59.4,31.7,67.2}"
: "${MAXZOOM:=12}"
: "${KEEP_DOWNLOADS:=0}"
: "${IMAGE:=ghcr.io/oldbear24/truck-dispatch-mapdata}"
: "${PUSH:=0}" # 1 publishes for amd64 and arm64 instead of loading locally

work="$PWD/data/build/$REGION"
mkdir -p "$work"/{roads,tiles,image} data/osm
as_me=(--rm --user "$(id -u):$(id -g)")

if [ ! -f "$work/image/version" ]; then
  docker build -t truck-dispatch-maptools -f tools/mapdata/Dockerfile .
  docker run "${as_me[@]}" -e EXTRACTS="$EXTRACTS" -e BBOX="$BBOX" -e MAXZOOM="$MAXZOOM" -e KEEP_DOWNLOADS="$KEEP_DOWNLOADS" \
    -v "$PWD/data/osm:/downloads" -v "$work/roads:/roads" -v "$work/tiles:/tiles" truck-dispatch-maptools

  docker run "${as_me[@]}" -v "$work:/work" -w /work/roads ghcr.io/valhalla/valhalla:3.9.3 bash -euo pipefail -c '
    valhalla_build_config --mjolnir-tile-dir /work/roads/tiles --mjolnir-admin /work/roads/admins.sqlite \
      --mjolnir-tile-extract /work/image/valhalla_tiles.tar >build.json
    valhalla_build_admins -c build.json region.osm.pbf
    valhalla_build_tiles -c build.json region.osm.pbf
    valhalla_build_extract -c build.json --overwrite
    # The finished tiles are read straight from the archive.
    valhalla_build_config --mjolnir-tile-dir /routes/unused --mjolnir-tile-extract /routes/valhalla_tiles.tar >/work/image/valhalla.json'

  mv "$work/tiles/region.pmtiles" "$work/image/region.pmtiles"
  chmod 644 "$work"/image/*
  (cd "$work/image" && sha256sum region.pmtiles >version)
  rm -rf "$work/roads" "$work/tiles"
fi
ls -lh "$work/image"

for part in map routes; do
  output=(--load)
  if [ "$PUSH" = 1 ]; then output=(--push --platform linux/amd64,linux/arm64); fi
  docker buildx build "${output[@]}" --provenance=false --target "$part" -t "$IMAGE:$REGION-$part" \
    -f tools/mapdata/images.Dockerfile --build-context scripts=tools/mapdata "$work/image"
done
