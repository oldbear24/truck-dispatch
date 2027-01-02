import type { LandOnMap, SpotOnLand, YardOnLand } from '../map/land';
import type { Line } from '../lines/api';
import { berthsOf, wayBeside } from '../lines/berths';
import { landKindOf } from '../yard/landPlan';
import { loadGround } from '../lines/ground';
import type { LngLat } from '../map/style';
import type { YardSize } from '../yard/plan';
import { plans, yardSizes } from '../yard/plan';
import type { BuildingKind, BuildingLevel, PlotView } from '../yard/plots';
import type { Parked } from '../yard/vehicle';
import { inventedPlate } from '../plates/plate';

// Two yards for the sample of the map in 3D: a large one with everything, and a small one on a hillside.

const order: readonly BuildingKind[] = ['warehouse', 'workshop', 'office', 'warehouse', 'fuel', 'wash', 'museum', 'warehouse', 'office', 'warehouse'];
const models = ['bozena', 'regional', 'longhaul', 'heavy'] as const;

function yard(id: number, at: YardOnLand['at'], size: YardSize, count: number): YardOnLand {
  const plots = plans[size].plots.map((_, i): PlotView => ({ kind: order[i]!, level: (size === 'large' ? 3 : 2) as BuildingLevel, site: null }));
  const parked: Parked[] = Array.from({ length: count }, (_, i) => ({ id: i + 1, number: i + 1, isHome: true, vehicle: { model: models[i % 4]!, plate: inventedPlate('CZ', i), sign: 'Novák Trans' } }));
  return { id, at, size, key: size, vehicles: [], make: () => ({ plots, dress: { look: {}, company: { name: 'Novák Trans', colours: ['#5fa23f', '#f3e6c3'] }, isHome: true, isOpen: false, isChristmas: false }, parked }) };
}

/** Every kind once, at real places. */
export const sampleSpots: readonly SpotOnLand[] = ([
  ['warehouse', 15.7905, 50.2225], ['industrial', 15.7925, 50.2165], ['rail', 15.8035, 50.2150], ['port', 15.8120, 50.1985], ['market', 15.8240, 50.2215], ['customer', 15.8330, 50.2190],
  ['services', 15.7990, 50.2275], ['rest_area', 15.7860, 50.2275], ['parking', 15.7825, 50.2205], ['fuel', 15.8075, 50.2235],
  // A real one at the D1 motorway
  ['services', 14.54258, 50.01031, 'd1'],
] as const).map(([kind, lon, lat, id = kind]) => ({ id, kind, at: [lon, lat] }));
const places: Record<string, LngLat> = { prague: [14.58603, 50.03758], hamburg: [10.10754, 53.51133], dresden: [13.70757, 51.06161], magdeburg: [11.68193, 52.20496] };
/** The same as the game makes from its lines. */
export const sampleBerths = async (): Promise<readonly SpotOnLand[]> => {
  const [{ default: rail }, { default: river }] = await Promise.all([import('./rail.json'), import('./river.json')]);
  const stops = (a: string, b: string): Line['stops'] => [a, b].map((place) => ({ id: place, place, city: place, name: place, at: places[place]! })) as Line['stops'];
  return berthsOf([{ stops: stops('prague', 'hamburg'), id: 'rail', kind: 'train', points: rail.points as LngLat[], meters: rail.meters }, { stops: stops('dresden', 'magdeburg'), id: 'river', kind: 'boat', points: river.points as LngLat[], meters: river.meters }], (place) => places[place]);
};

export const sampleYards: readonly YardOnLand[] = [yard(1, [15.8, 50.2205], 'large', 9), yard(2, [12.8, 47.325], 'small', 3)];

/** Own land at all six stops. Its size is that of ?lands=small, medium or large. */
export async function sampleLands(size: YardSize | null): Promise<readonly LandOnMap[]> {
  if (!size) return [];
  const [{ default: rail }, { default: river }] = await Promise.all([import('./rail.json'), import('./river.json'), loadGround()]);
  const ends = (...ids: string[]) => ids.map((id) => ({ id })) as Line['stops'];
  const lines: Pick<Line, 'id' | 'kind' | 'points' | 'meters' | 'stops'>[] = [
    { id: 'rail', kind: 'train', points: rail.points as LngLat[], meters: rail.meters, stops: ends('prague', 'hamburg') }, { id: 'river', kind: 'boat', points: river.points as LngLat[], meters: river.meters, stops: ends('dresden', 'magdeburg') },
    { id: 'air', kind: 'plane', points: [], meters: 0, stops: ends('prague-airport', 'vienna-airport') },
  ];
  const level = (yardSizes.indexOf(size) + 1) as BuildingLevel;
  const built = (kind: 'crane' | 'works' | 'store' | 'office' | 'tank') => ({ kind, level, site: null });
  return lines.flatMap((line) => line.stops.flatMap(({ id }): LandOnMap[] => {
    const along = wayBeside(line, id);
    return along ? [{ id: `land ${id}`, kind: landKindOf(line.kind), size, along, ...(places[id] && { near: places[id] }), key: size, make: () => ({ company: { name: 'Novák Trans', colours: ['#5fa23f', '#f3e6c3'] }, places: { crane: built('crane'), works: built('works'), plots: (['store', 'tank', 'office', 'store', 'store', 'office', 'tank', 'store', 'office', 'tank'] as const).map(built) } }) }] : [];
  }));
}
