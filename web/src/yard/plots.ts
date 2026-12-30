import type { Plate } from '../plates/plate';

import type { Vehicle } from '../garage/catalogue/vehicles';

// What stands on the plots of a yard, as plain data.

export const buildingKinds = ['workshop', 'warehouse', 'office', 'fuel', 'wash', 'museum'] as const;
export type BuildingKind = (typeof buildingKinds)[number];
export type BuildingLevel = 1 | 2 | 3;
/** How far a building site has come: the pit, the walls, and the whole building before its paint and its windows. */
export type SiteStep = 1 | 2 | 3;

/** A plot as one sees it. A building works on while it gets a higher level, so both can be there. */
export interface PlotView {
  kind: BuildingKind | null;
  /** 0 when nothing is finished yet. */
  level: 0 | BuildingLevel;
  site: { level: BuildingLevel; step: SiteStep } | null;
  /** The names of the service trucks of this workshop. Null for one that is on its way, because its bay stays free. */
  helpers?: readonly (string | null)[];
  /** Who stands in this museum, in the order of its stands. Null for a free one. */
  guests?: readonly (Vehicle | null)[];
  /** Their number plates, in the same order. */
  plates?: readonly (Plate | null)[];
}

/** Where they stand on the plot, by the level of the workshop: along the front, and with the front out of a bay. During work on the building, they are inside. */
const bays: Record<BuildingLevel, readonly { x: number; z: number; turn: number }[]> = {
  1: [{ x: -0.4, z: 3.5, turn: 180 }], 2: [{ x: -0.6, z: 4.4, turn: 180 }], 3: [{ x: -1.4, z: 4.45, turn: 180 }, { x: 4, z: 1.1, turn: -90 }],
};
/** Those who are at home, each in the own bay. */
export const baysOf = ({ kind, level, site, helpers = [], plates = [] }: PlotView): readonly { x: number; z: number; turn: number; name: string; plate?: Plate }[] =>
  (kind === 'workshop' && level && !site ? bays[level].flatMap((bay, i) => (helpers[i] ? [{ ...bay, name: helpers[i], ...(plates[i] && { plate: plates[i] }) }] : [])) : []);

/** The step of a building site at some moment. All three take the same time. */
export function stepAt({ startedAt, endsAt }: { startedAt: number; endsAt: number }, now: number): SiteStep {
  const share = (now - startedAt) / Math.max(1, endsAt - startedAt);
  return share < 1 / 3 ? 1 : share < 2 / 3 ? 2 : 3;
}

/** Metres from the ground to the highest point of each level. */
export const heights: Record<BuildingKind, readonly [number, number, number]> = {
  workshop: [5.6, 7, 11.3], warehouse: [5.7, 7.6, 12.5], office: [6, 8.8, 17], fuel: [3.8, 5.7, 7.8], wash: [4.8, 6.4, 8.1], museum: [5.9, 7, 12.47],
};
export const heightOf = (kind: BuildingKind, level: BuildingLevel): number => heights[kind][level - 1]!;
/** Over the plot, with room for its load above the new building. */
export const craneHeight = (kind: BuildingKind, level: BuildingLevel): number => Math.max(11.5, heightOf(kind, level) + 4.5);

/** How high a finger or a click finds something on a plot. A crane does not count. */
export const highOf = ({ kind, level, site }: PlotView): number => (
  !kind ? 2.8 : Math.max(level ? heightOf(kind, level) : 0, site ? Math.max(3, heightOf(kind, site.level) * [0.2, 0.6, 1][site.step - 1]!) : 0)
);

/** Where the front of each building ends, and the scaffold begins. */
const fronts: Record<BuildingKind, readonly [number, number, number]> = {
  workshop: [1.8, 2.4, 2.5], warehouse: [1.5, 2.5, 3.1], office: [0.4, 2.5, 3.2], fuel: [1.9, 2.2, 2.2], wash: [1.3, 4, 3.8], museum: [3, 3, 3.1],
};
/** The scaffold of a site: its nearest line, and the height of its boards. Nobody needs one for a pit. */
export function scaffoldOf({ kind, level, site }: PlotView): { z: number; decks: number[] } | null {
  if (!kind || !site || (site.step === 1 && !level)) return null;
  const isLow = kind === 'fuel' || kind === 'wash';
  const high = heightOf(kind, site.step === 3 || !level ? site.level : (level as BuildingLevel)) * (site.step === 2 && !level ? 0.75 : 1);
  const count = Math.max(1, Math.min(isLow ? 2 : 5, Math.floor((high - 0.6) / 2)));
  return { z: fronts[kind][Math.max(site.level, level || 1) - 1]!, decks: Array.from({ length: count }, (_, i) => 1.9 + i * 2) };
}

export const buildingNames: Record<BuildingKind, string> = { workshop: 'Workshop', warehouse: 'Warehouse', office: 'Office', fuel: 'Fuel station', wash: 'Truck wash', museum: 'Museum' };

/** Such as "Plot 2, free" or "Plot 1, Workshop, level 2, building level 3". */
export function plotText(index: number, plot: PlotView): string {
  const { kind, level, site } = plot;
  const names = baysOf(plot).map(({ name }) => name);
  const parts = [`Plot ${index + 1}`, kind ? buildingNames[kind] : 'free', kind && level > 0 && `level ${level}`, site && (level ? `building level ${site.level}` : 'building site'), names.length > 0 && `${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'} at home`];
  return parts.filter(Boolean).join(', ');
}
