import type { Map as MapLibre } from 'maplibre-gl';
import type { Air, CarOnLand, Land, OnLand, SpotOnLand, TrainOnLand, LandOnMap, YardOnLand } from '../map/land';
import type { LngLat } from '../map/style';
import type { Season } from '../yard/outside';
import { begins, Map3d, pitchAt, whole } from './Map3d';
import { Names } from './names';

// Puts the land in 3D under a map that is already there, and takes it away again.

/** As near as one can come, with the land and without it. */
const [nearest, usual] = [20.5, 16];

export function attach(map: MapLibre, known: ReadonlySet<string>, season: Season | undefined, yards: readonly YardOnLand[], spots: Promise<readonly SpotOnLand[]>, lands: readonly LandOnMap[] = []): Land {
  const { lng, lat } = map.getCenter();
  const land = new Map3d(map, { map: `${location.origin}/tiles/region.pmtiles`, heights: `${location.origin}/heights` }, [lng, lat], season, yards, spots, lands);
  land.quick = 4;

  // The nearer one is, the more the map tilts, and one can tilt it by hand, too.
  let lean = 0;
  let [asked, given] = [map.getPitch(), map.getPitch()];
  map.setTransformCameraUpdate(({ zoom, pitch }) => {
    // The map counts on from one of both, and the difference is what the hand has done.
    const moved = Math.abs(pitch - given) < Math.abs(pitch - asked) ? pitch - given : pitch - asked;
    asked = pitch;
    if (zoom < begins) lean = 0;
    const own = pitchAt(zoom);
    if (Math.abs(moved) < 20) lean = Math.max(-own, Math.min(72 - own, lean + moved));
    return { pitch: given = Math.max(0, Math.min(72, own + lean)) };
  });
  map.setMaxPitch(75);
  map.setMaxZoom(nearest);
  map.dragRotate.enable();
  map.touchZoomRotate.enableRotation();
  // Under the land, the flat map has nothing to draw.
  const layers = map.getStyle().layers.filter((l) => l.type !== 'background').map((l) => ({ id: l.id, from: l.minzoom ?? 0, to: l.maxzoom ?? 24, isText: l.type === 'symbol' }));
  for (const l of layers) map.setLayerZoomRange(l.id, l.from, Math.min(l.to, l.isText ? begins + 0.1 : whole + 0.05));

  // Every sign of the game asks the map where its place is on the screen. In 3D, the land there can be higher or lower.
  const flat = map.project.bind(map);
  map.project = (at) => land.project(at) ?? flat(at);
  // Far out, north is always up.
  const straighten = () => { if (map.getZoom() < begins && map.getBearing() !== 0) map.easeTo({ bearing: 0, duration: 400 }); };
  map.on('zoomend', straighten);

  const names = new Names(map, known, () => land.isSeen && !land.isSitting); // beside an own train, they would hang in the sky
  land.onPlaces = (places) => names.add(places);

  return {
    get isSeen() { return land.isSeen; },
    sit: (seat) => land.sit(seat),
    get isSitting() { return land.isSitting; },
    get ready() { return land.isSitting && land.gaps.seen ? 1 - land.gaps.missing / land.gaps.seen : 0; },
    prepare: (at) => land.prepare(at),
    drawRoads: (kind: string, lines: readonly LngLat[][]) => land.drawRoads(kind, lines),
    show: (vehicles: readonly OnLand[]) => land.show(vehicles),
    drive: (car: CarOnLand | null) => { land.ownCar = car; },
    trains: (list: readonly TrainOnLand[]) => { land.ownTrains = list; },
    yards: (list: readonly YardOnLand[]) => land.setYards(list),
    lands: (list: readonly LandOnMap[]) => land.setLands(list),
    yardAt: (id: number) => land.yardAt(id),
    landAt: (id: string) => land.landAt(id),
    spotAt: (id: string) => land.spotAt(id),
    standAt: (id: number) => land.standAt(id),
    isAtHome: (id: number) => land.isAtHome(id),
    homeOf: (id: number) => land.homeOf(id),
    shine: ({ hour, outside, day }: Air) => land.shine(hour, outside, day),
    dispose: () => {
      names.dispose();
      map.off('zoomend', straighten);
      map.project = flat;
      map.setTransformCameraUpdate(null);
      for (const l of layers) if (map.getLayer(l.id)) map.setLayerZoomRange(l.id, l.from, l.to);
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.setMaxZoom(usual);
      map.jumpTo({ pitch: 0, bearing: 0 });
      map.setMaxPitch(60);
      map.getCanvas().style.opacity = '';
      land.dispose();
    },
  };
}
