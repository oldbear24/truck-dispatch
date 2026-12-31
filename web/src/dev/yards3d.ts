import type { YardOnLand } from '../map/land';
import type { YardSize } from '../yard/plan';
import { plans } from '../yard/plan';
import type { BuildingKind, BuildingLevel, PlotView } from '../yard/plots';
import type { Parked } from '../yard/vehicle';
import { inventedPlate } from '../plates/plate';

// Two yards for the sample of the map in 3D: a large one with everything, and a small one on a hillside.

const order: readonly BuildingKind[] = ['warehouse', 'workshop', 'office', 'warehouse', 'fuel', 'wash', 'museum', 'warehouse', 'office', 'warehouse'];
const models = ['bozena', 'regional', 'longhaul', 'heavy'] as const;

function yard(id: number, at: YardOnLand['at'], size: YardSize, count: number): YardOnLand {
  const plots = plans[size].plots.map((_, i): PlotView => ({ kind: order[i]!, level: (size === 'large' ? 3 : 2) as BuildingLevel, site: null }));
  const parked: Parked[] = Array.from({ length: count }, (_, i) => ({ id: i + 1, number: i + 1, isHome: true, vehicle: { model: models[i % 4]!, plate: inventedPlate('CZ', i), sign: 'Novák Trans' } }));
  return { id, at, size, key: size, make: () => ({ plots, dress: { look: {}, company: { name: 'Novák Trans', colours: ['#5fa23f', '#f3e6c3'] }, isHome: true, isOpen: false, isChristmas: false }, parked }) };
}

export const sampleYards: readonly YardOnLand[] = [yard(1, [15.8, 50.2205], 'large', 9), yard(2, [12.8, 47.325], 'small', 3)];
