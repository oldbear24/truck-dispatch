import { build, getYardCatalogue, type LevelTerms, type Plot, stopBuilding, tearDown, type Yard } from '../api';
import type { Address } from '../address';
import type { IconName } from '../Icon';
import type { YardSize } from '../yard/plan';
import { type BuildingKind, type BuildingLevel, buildingKinds, buildingNames } from '../yard/plots';
import { factsOf, purposes } from './words';

/** A place for a building, in a yard or on the land beside a terminal, an airport or a port. */
export interface GroundPlot extends Pick<Plot, 'level' | 'site' | 'back'> { plot: number | string; kind: string | null }
/** What the server says about the prices, for both of them. */
export interface GroundTerms {
  sizes: Record<YardSize, { sites: number; allows: Record<string, { level: BuildingLevel; count: number }> }>;
  buildings: Record<string, LevelTerms[]>;
  billDays: number;
}

/** Everything that the panel for a building has to know about where it stands. So a yard and the land of a line have the same one. */
export interface Ground<T extends GroundTerms = GroundTerms> {
  /** For the memory of what was decided: no two grounds have the same. */
  key: string;
  /** Its page without an open plot. */
  home: Address;
  /** In "This needs a larger yard". */
  larger: string;
  /** In "Only 2 fit into this yard". */
  here: string;
  size: YardSize;
  isAsleep: boolean;
  plots: readonly GroundPlot[];
  terms: () => Promise<T>;
  /** What can stand on this plot. */
  kinds: (plot: GroundPlot) => readonly string[];
  name: (kind: string) => string;
  icon: (kind: string) => IconName;
  purpose: (kind: string) => string;
  facts: (kind: string, level: BuildingLevel, terms: LevelTerms, billDays: number) => string[];
  /** What else is gone with a building. */
  lost: (kind: string) => string | undefined;
  build: (plot: GroundPlot, kind: string, price: number, key: string) => Promise<unknown>;
  stop: (plot: GroundPlot, key: string) => Promise<unknown>;
  tearDown: (plot: GroundPlot, key: string) => Promise<unknown>;
}

export const yardGround = (yard: Yard): Ground<Awaited<ReturnType<typeof getYardCatalogue>>> => ({
  key: String(yard.id), home: { panel: 'home', ...(!yard.isHome && { yard: yard.id }) }, larger: 'a larger yard', here: 'into this yard',
  size: yard.size, isAsleep: yard.isAsleep, plots: yard.plots,
  terms: () => getYardCatalogue(yard.id),
  kinds: () => buildingKinds,
  name: (kind) => buildingNames[kind as BuildingKind], icon: (kind) => kind as BuildingKind, purpose: (kind) => purposes[kind as BuildingKind],
  facts: (kind, ...more) => factsOf(kind as BuildingKind, ...more),
  lost: (kind) => (kind === 'fuel' ? 'The fuel in its tank is gone. You have not paid for it.' : undefined),
  build: ({ plot }, kind, price, key) => build(yard.id, plot as number, kind as BuildingKind, price, key),
  stop: ({ plot }, key) => stopBuilding(yard.id, plot as number, key),
  tearDown: ({ plot }, key) => tearDown(yard.id, plot as number, key),
});
