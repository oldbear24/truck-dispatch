import { landSizes, type Place, plotSize, type YardPlan, type YardSize } from './plan';
import type { BuildingLevel, PlotView, SiteStep } from './plots';

// The land of a line as plain numbers, so that the page can find its places without three.js. X goes along its front, where the track, the plane or
// the boat is, and its middle is 0. The front is 0 along Z, and the land lies behind it.

export type LandKind = 'train' | 'plane' | 'boat';
/** Nobody can buy land beside the quay of a ship yet. Until it has a look of its own, it is that of a boat. */
export const landKindOf = (kind: LandKind | 'ship'): LandKind => (kind === 'ship' ? 'boat' : kind);
export type FrontKind = 'crane' | 'works';
export type PlotKind = 'store' | 'office' | 'tank';
export interface LandPlaceView { kind: FrontKind | PlotKind | null; /** 0 when nothing is finished yet. */ level: 0 | BuildingLevel; site: { level: BuildingLevel; step: SiteStep } | null }
export interface LandPlaces { crane: LandPlaceView; works: LandPlaceView; /** In the order of their numbers, from 1 on. */ plots: readonly LandPlaceView[] }

/** The own workshop for trains, planes and boats, and what loads them. */
export const worksSize = { wide: 34, deep: 26 } as const;
export const loaderSize = { wide: 30, deep: 12 } as const;
/** Where the middle of a carrier stands inside, and how it is turned, in degrees. A boat stays in the water before the hall. */
export const standIn: Record<LandKind, { x: number; z: number; turn: number }> = { train: { x: 0, z: -7.2, turn: 0 }, plane: { x: 0, z: -12.4, turn: -90 }, boat: { x: 0, z: 6.4, turn: 0 } };

export interface LandPlan { wide: number; deep: number; /** The middle of each of the two fixed places, along the front. */ works: number; crane: number; plots: readonly Place[]; /** The middle of the lane from the gate, which is at the right end. */ lane: number }
/** The free strip between the fence and what stands on the land. */
export const edge = 0.7;
const planOf = (size: YardSize, count: number, more: readonly Place[] = []): LandPlan => {
  const { wide, deep } = landSizes[size];
  const works = -wide / 2 + 3 + worksSize.wide / 2;
  const back = -deep + edge + plotSize.depth / 2;
  // They begin at the right end, near the gate, as the plots of a yard. A crane for a building needs room beside it.
  const plots = Array.from({ length: count }, (_, i) => ({ x: wide / 2 - 2.5 - plotSize.width / 2 - i * plotSize.step, z: back, turn: 0 }));
  return { wide, deep, works, crane: works + worksSize.wide / 2 + 4 + loaderSize.wide / 2, plots: [...plots, ...more], lane: back + plotSize.depth / 2 + 3.4 };
};

export const landPlans: Record<YardSize, LandPlan> = {
  small: planOf('small', 3),
  medium: planOf('medium', 6),
  // Two plots look at the open ground from the right end.
  large: planOf('large', 8, [{ x: 72.8, z: -20, turn: -90 }, { x: 72.8, z: -35, turn: -90 }]),
};
/** Where the track runs: through the workshop and under the crane. */
export const track = -7.2;

/** The places in the order in which the scene and the page count them: the two at the front, and then the plots. */
export const landOrder = (places: number): string[] => ['works', 'crane', ...Array.from({ length: places }, (_, i) => String(i + 1))];
/** How much room each of them has, and how high it can be. */
export const roomOf = (place: string): { wide: number; deep: number; high: number } =>
  (place === 'works' ? { ...worksSize, high: 11 } : place === 'crane' ? { ...loaderSize, high: 13 } : { wide: plotSize.width, deep: plotSize.depth, high: 9 });

/** The same in the words of a yard, for everything in the scene that counts its places. Nobody parks here. */
const asYard = (size: YardSize): YardPlan => {
  const { wide, deep, works, crane, plots } = landPlans[size];
  return {
    size, left: -wide / 2, back: -deep, rows: [], parking: [], lamps: [], tree: { x: 0, z: 0 }, middle: [0, 1.5, -deep / 2 + 4],
    plots: [{ x: works, z: -worksSize.deep / 2, turn: 0 }, { x: crane, z: -loaderSize.deep / 2, turn: 0 }, ...plots],
    lights: [{ x: crane, z: -4 }, { x: wide / 4, z: -deep / 2 }],
  };
};
export const landYards: Record<YardSize, YardPlan> = { small: asYard('small'), medium: asYard('medium'), large: asYard('large') };

/** How far the picture reaches in front of the land, so that one sees who stands there. */
const inFront: Record<LandKind, number> = { train: 7, plane: 34, boat: 14 };
export const cornersOfLand = (kind: LandKind, size: YardSize): [number, number, number][] => {
  const { wide, deep } = landPlans[size];
  return [[-wide / 2, 0, inFront[kind]], [wide / 2, 0, inFront[kind]], [-wide / 2, 7, -deep], [wide / 2, 7, -deep]];
};

/** Half of the length, the height and half of the width of a carrier. */
export const carrierSize: Record<LandKind, { x: number; y: number; z: number }> = { train: { x: 9.6, y: 4.6, z: 1.6 }, plane: { x: 13, y: 8, z: 13 }, boat: { x: 42, y: 6, z: 5.6 } };
export interface Stand { x: number; y: number; z: number; turn: number }
/** Where the own carriers stand: one in the works, one under the crane, and the others where they wait for it. */
export function standsFor(kind: LandKind, size: YardSize, carriers: readonly { isInside: boolean }[]): Stand[] {
  const { works, crane } = landPlans[size];
  let outside = 0;
  let inside = 0;
  return carriers.map(({ isInside }): Stand => {
    if (isInside) {
      const { x, z, turn } = standIn[kind];
      // The largest works have room for two.
      const second = inside++ ? (kind === 'plane' ? 0 : kind === 'train' ? 5 : 13) : 0;
      return { x: works + x, y: kind === 'boat' ? -1.6 : 0.1, z: z + (kind === 'train' ? -second : second), turn };
    }
    const i = outside++;
    if (kind === 'train') return i < 2 ? { x: crane + 4.5 + i * 20.5, y: 0.1, z: track, turn: 0 } : { x: crane + 25 - (i - 2) * 20.5, y: 0.1, z: 4.6, turn: 0 }; // on the left of the crane, its loader turns
    if (kind === 'plane') return { x: crane + [0, 34, -34, 68, -68][i % 5]!, y: 0.1, z: 22 + Math.floor(i / 5) * 34, turn: 0 };
    return { x: crane, y: -1.6, z: 6.4 + i * 13, turn: 0 };
  });
}

/** What the workers, the crane and the digger of a yard have to know. Only the plots have them, and the two places at the front stand still. */
const like: Record<PlotKind, 'warehouse' | 'office' | 'fuel'> = { store: 'warehouse', office: 'office', tank: 'fuel' };
export const sitesOf = ({ plots }: LandPlaces): PlotView[] => {
  const nothing: PlotView = { kind: null, level: 0, site: null };
  return [nothing, nothing, ...plots.map(({ kind, level, site }) => ({ kind: kind ? like[kind as PlotKind] ?? 'warehouse' : null, level, site }))];
};
