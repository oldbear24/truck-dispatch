# Copies the background map into the volume that the game serves it from.
set -eu
if cmp -s /map/version /tiles/region.version; then
  echo "map: up to date"
  exit 0
fi
cp /map/region.pmtiles /tiles/region.pmtiles.part
mv /tiles/region.pmtiles.part /tiles/region.pmtiles
cp /map/version /tiles/region.version
echo "map: installed"
