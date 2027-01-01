import type { Group } from 'three';
import type { Nature } from '../outside';
import { landSizes, type Place, plotSize, type YardSize } from '../plan';
import type { BuildingKind, BuildingLevel, SiteStep } from '../plots';
import { addBuilding } from './buildings';
import { type Company, createName } from './decor';
import { Builder } from './kit';
import { addStore, addTank, colourOf, lineSign } from './linePlots';
import { bollard, lampPost, matt, pallet, pane, tree } from './props';
import { addFreePlot, addSite } from './site';
import { addLoader, addWorks, type LandKind, loaderSize, rails, worksSize } from './works';

// The own siding, hangar or berth of a company: a piece of land beside the terminal, the apron or the quay. X goes along its front, where the track, the
// plane or the boat is, and its middle is 0. The front is 0 along Z, and the land lies behind it.

export type FrontKind = 'crane' | 'works';
export type PlotKind = 'store' | 'office' | 'tank';
export interface LandPlaceView { kind: FrontKind | PlotKind | null; /** 0 when nothing is finished yet. */ level: 0 | BuildingLevel; site: { level: BuildingLevel; step: SiteStep } | null }
export interface LandPlaces { crane: LandPlaceView; works: LandPlaceView; /** In the order of their numbers, from 1 on. */ plots: readonly LandPlaceView[] }

export interface LandPlan { wide: number; deep: number; /** The middle of each of the two fixed places, along the front. */ works: number; crane: number; plots: readonly Place[]; /** The middle of the lane from the gate, which is at the right end. */ lane: number }
/** The free strip between the fence and what stands on the land. */
const edge = 0.7;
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
const track = -7.2;
/** Which building of the yard has the same size, for its building site. */
const like: Record<PlotKind, BuildingKind> = { store: 'warehouse', office: 'office', tank: 'fuel' };
const steel = { gloss: 0.45, metal: 0.35 };
const coat = { gloss: 0.4 };

/** The land with everything on it that does not move. */
export function createLineLand(kind: LandKind, size: YardSize, places: LandPlaces, nature: Nature, company: Company): Group {
  const plan = landPlans[size];
  const b = new Builder();
  addGround(b, kind, plan);
  addFence(b, plan, company);
  for (const at of ['works', 'crane'] as const) b.place([plan[at], 0, 0], {}, () => addFront(b, kind, at, places[at]));
  plan.plots.forEach(({ x, z, turn }, i) => b.place([x, 0, z], { y: turn }, () => addPlace(b, kind, places.plots[i], nature)));
  addGoods(b, kind, plan);
  // Nothing grows where trucks turn, so the trees stand in the corners.
  const [right, left] = [plan.wide / 2, -plan.wide / 2];
  for (const [x, z, tall, shade] of [[left + 2, -worksSize.deep - 3.4, 1, 2], [right - 5.6, plan.lane + 6.2, 0.8, 0], [right - 8, plan.lane + 6.4, 0.65, 1]] as const) { b.block([1.8, 0.3, 1.8], [x, -0.05, z], '#c6ccd0', matt, 0.06); tree(b, [x, 0.2, z], tall, shade, nature); }
  const land = b.build();
  const name = createName(company.name, 9, 1.15);
  if (name) { name.position.set(right - signAt.fromRight, 3.6, signAt.z + 0.12); land.add(name); }
  return land;
}

/** The sign of the company is in the corner at the front, where everybody passes. */
const signAt = { fromRight: 6.6, z: -3 };

function addGround(b: Builder, kind: LandKind, plan: LandPlan): void {
  const { wide, deep, lane } = plan;
  b.block([wide, 0.4, deep], [0, -0.42, -deep / 2], '#6a737a', matt, 0.05);
  b.box([wide - 1, 0.03, 0.4], [0, -0.022, -worksSize.deep - 1], '#59626a', matt);
  // The lane from the gate to all plots
  for (let x = wide / 2 - 2; x > -wide / 2 + 6; x -= 5) b.box([2.4, 0.012, 0.15], [x, 0, lane], '#f4f6f7', matt);
  if (kind === 'train') rails(b, -wide / 2, wide / 2, track);
  // A red line that nobody passes while a plane turns
  if (kind === 'plane') for (const [z, colour] of [[-0.5, '#d8402f'], [-0.8, '#f4f6f7']] as const) b.box([wide - 1, 0.012, 0.2], [0, 0, z], colour, matt);
  if (kind === 'boat') {
    b.block([wide, 0.35, 0.7], [0, -0.1, -0.35], '#c6ccd0', matt, 0.05);
    for (let x = -wide / 2 + 5; x < wide / 2 - 3; x += 11) { b.rod(0.24, 0.5, [x, 0.48, -0.5], 'y', '#2b3238', coat, 12); b.rod(0.36, 0.14, [x, 0.74, -0.5], 'y', '#2b3238', coat, 12); b.box([0.5, 1.4, 0.3], [x + 4, -1.4, 0.1], '#20262c', matt); }
  }
}

/** Posts with a band in the colours of the company. The front is open, and so is the gate. */
function addFence(b: Builder, plan: LandPlan, { colours: [main, second] }: Company): void {
  const { wide, deep, lane } = plan;
  const [x, back] = [wide / 2 - 0.15, -deep + 0.15];
  const side = (from: number, to: number, at: number, isAlong: boolean) => {
    const long = Math.abs(to - from);
    const middle = (from + to) / 2;
    const count = Math.max(1, Math.round(long / 3));
    for (let i = 0; i <= count; i++) { const p = from + ((to - from) * i) / count; b.box([0.1, 1.9, 0.1], isAlong ? [p, 0, at] : [at, 0, p], '#56616a', steel); }
    for (const [y, high, colour] of [[0.35, 0.06, '#8b949a'], [0.75, 0.06, '#8b949a'], [1.15, 0.34, main], [1.52, 0.1, second]] as const) b.box(isAlong ? [long, high, 0.05] : [0.05, high, long], isAlong ? [middle, y, at] : [at, y, middle], colour, coat);
  };
  // The track leaves the land at both ends.
  side(back, -12, -x, false);
  side(-x, x, back, true);
  side(back, lane - 4, x, false);
  side(lane + 4, -12, x, false);
  for (const z of [lane - 4, lane + 4]) { b.block([0.5, 2.5, 0.5], [x, 0, z], '#e6ebee', matt, 0.04); b.block([0.6, 0.2, 0.6], [x, 2.5, z], main, coat, 0.03); bollard(b, [x - 1.6, 0, z]); }
  // A small house for the guard
  const z = lane + 4.6;
  b.block([2.4, 2.5, 2.2], [x - 1.6, 0, z + 1.7], '#eef1f2', { gloss: 0.2 }, 0.06); b.block([2.9, 0.22, 2.7], [x - 1.6, 2.5, z + 1.7], main, coat, 0.05); pane(b, [x - 1.6, 1.5, z + 0.58], [1.5, 0.8], 0.8, 180);
  const middle = wide / 2 - signAt.fromRight;
  for (const dx of [-4.4, 4.4]) b.box([0.14, 4.2, 0.14], [middle + dx, 0, signAt.z - 0.05], '#2f3943', steel);
  b.block([9.8, 1.6, 0.16], [middle, 2.75, signAt.z], main, coat, 0.05); b.box([9.8, 0.1, 0.18], [middle, 2.85, signAt.z], second, coat);
  for (let i = -plan.wide / 2 + 12; i < plan.wide / 2 - 6; i += 30) lampPost(b, [i, 0, lane + 3.3], 0);
}

function addPlace(b: Builder, land: LandKind, place: LandPlaceView | undefined, nature: Nature): void {
  const kind = place?.kind as PlotKind | null | undefined;
  if (!place || !kind) return addFreePlot(b, nature);
  const { level, site } = place;
  if (site) return addSite(b, { kind: like[kind], level, site }, nature);
  if (!level) return;
  if (kind === 'store') addStore(b, land, level, nature);
  else if (kind === 'tank') addTank(b, land, level);
  else { addBuilding(b, 'office', level, nature); b.bar([-5.6, 0, 4.9], [-5.6, 3, 4.9], 0.12, '#39424c', matt); lineSign(b, land, [-5.6, 3.4, 4.95], 0.6); }
}

function addFront(b: Builder, kind: LandKind, at: FrontKind, { level, site }: LandPlaceView): void {
  const { wide, deep } = at === 'works' ? worksSize : loaderSize;
  const add = (of: BuildingLevel) => (at === 'works' ? addWorks(b, kind, of) : addLoader(b, kind, of));
  // What is there works on until the new one is nearly finished.
  if (level && (!site || site.step < 3)) add(level);
  else if (!site) return addFree(b, kind, wide, deep);
  else if (site.step === 3) b.raw(Infinity, 0.5, () => add(site.level));
  else addFrame(b, at, wide, deep, site.step);
  if (site) addBarriers(b, kind, wide, deep);
}

/** Only painted corners and a sign, because trains, planes and boats are here in the meantime. */
function addFree(b: Builder, kind: LandKind, wide: number, deep: number): void {
  const [x, z] = [wide / 2 - 0.6, deep - 0.8];
  for (const sx of [-1, 1]) for (const sz of [-1, -z]) { const inside = sz === -1 ? -1 : 1; b.box([2.2, 0.014, 0.22], [sx * (x - 1), 0.002, sz], '#ffc22e', matt); b.box([0.22, 0.014, 2.2], [sx * x, 0.002, sz + inside], '#ffc22e', matt); }
  for (const sx of [-0.9, 0.9]) b.box([0.14, 2, 0.14], [sx, 0, -deep + 0.9], '#56616a', steel);
  b.block([2.7, 1.9, 0.14], [0, 1.2, -deep + 1], colourOf[kind], coat, 0.04);
  for (const size of [[1.1, 0.26], [0.26, 1.1]] as const) b.box([...size, 0.05], [0, 2.15 - size[1] / 2, -deep + (size[0] > 0.5 ? 1.09 : 1.092)], '#ffffff', { glow: '#ffffff', glowPower: 0.3 });
}

/** First the pits for the feet with heaps of earth, and then a frame of steel. The track stays free. */
function addFrame(b: Builder, at: FrontKind, wide: number, deep: number, step: 1 | 2): void {
  const high = at === 'works' ? 8.4 : 9;
  const across = at === 'works' ? 5 : 3;
  const rows = [-1.6, -deep + 1.4];
  for (let i = 0; i < across; i++) {
    const x = -wide / 2 + 2 + (i * (wide - 4)) / (across - 1);
    for (const z of rows) {
      b.box([2, 0.02, 2], [x, 0.004, z], '#6d5138', matt); b.block([1, 0.3, 1], [x, 0, z], '#b9bfc3', matt, 0.04);
      if (step === 1) { b.ball([1.1, 0.7, 0.9], [x + (i ? -2.1 : 2.1), 0.05, z], '#8a6746', matt); for (const s of [-0.25, 0.25]) b.box([0.05, 0.9, 0.05], [x + s, 0.3, z], '#a5542f', matt); } else b.box([0.34, high, 0.34], [x, 0.3, z], '#c9402f', coat);
    }
    if (step === 2) b.box([0.3, 0.42, deep - 3], [x, high, -deep / 2 - 0.1], '#c9402f', coat);
  }
  if (step === 2) for (const z of rows) { b.box([wide - 4, 0.42, 0.3], [0, high, z], '#c9402f', coat); b.bar([-wide / 2 + 2, 0.5, z], [-wide / 2 + 2 + (wide - 4) / (across - 1), high, z], 0.12, '#d9645a', coat); }
  pallet(b, [wide / 2 - 3.4, 0, -deep + 4.2], 2, '#b9bfc3'); pallet(b, [wide / 2 - 5.2, 0, -deep + 4.4], 1, '#c9402f');
}
function addBarriers(b: Builder, kind: LandKind, wide: number, deep: number): void {
  for (let x = -wide / 2 + 1.4; x < wide / 2; x += 3.1) {
    b.box([2.5, 0.22, 0.06], [x, 0.85, -deep - 0.5], '#f4f6f7', matt); for (const s of [-0.8, 0, 0.8]) b.box([0.4, 0.23, 0.07], [x + s, 0.845, -deep - 0.5], '#d8402f', matt); for (const s of [-1.1, 1.1]) b.box([0.08, 0.95, 0.4], [x + s, 0, -deep - 0.5], '#56616a', matt);
  }
  for (const x of [-wide / 2 + 0.6, wide / 2 - 0.6]) { b.rod(0.1, 0.2, [x, 1.2, -deep - 0.5], 'y', '#ff9f1c', { gloss: 0.8, glow: '#ff8a14' }, 8); b.lamp([x, 1.3, -deep - 0.4], 1.6, '#ff9a2a'); }
  b.place([wide / 2 - 1.6, 0, -deep + 1.4], {}, () => { for (const s of [-0.5, 0.5]) b.box([0.08, 1.6, 0.08], [s, 0, 0], '#56616a', steel); b.block([1.5, 1, 0.1], [0, 1.1, 0], '#ffc22e', coat, 0.03); lineSign(b, kind, [0, 1.6, 0.03], 0.36); });
}

/** What waits for the next trip on the open ground beside the crane. */
function addGoods(b: Builder, kind: LandKind, { wide, crane }: LandPlan): void {
  const from = crane + loaderSize.wide / 2 + 4;
  const to = wide / 2 - (wide > 150 ? 17 : 8);
  const colours = ['#c9402f', '#2f6fb8', '#e0aa28', '#3f8f6a', '#8d9aa3'];
  for (let x = from, i = 0; x + 7 < to; x += 9, i++) {
    for (const [row, z] of (kind === 'train' ? [-14, -17.4, -20.8] : [-9, -13, -17]).entries()) {
      const colour = colours[(i * 2 + row) % colours.length]!;
      if (kind === 'train') for (let y = 0; y < 1 + ((i + row) % 3); y++) b.block([6.06, 2.55, 2.4], [x + 3, y * 2.6, z], colours[(i * 2 + row + y * 3) % colours.length]!, { gloss: 0.3 }, 0.05);
      if (kind === 'plane') for (const s of [0, 3]) { b.block([2.6, 0.3, 2], [x + 1.5 + s, 0.15, z], '#39424c', matt, 0.03); b.block([2.3, 1.5, 1.8], [x + 1.5 + s, 0.45, z], (i + row + s) % 2 ? '#e4e8ea' : colour, steel, 0.16); }
      if (kind === 'boat') {
        // Sand, gravel and coal between walls of concrete
        if (row === 2) { b.block([7.4, 2, 0.4], [x + 3.4, 0, -19.6], '#b9bfc3', matt, 0.04); for (const s of [-0.5, 7.2]) b.block([0.4, 2, 9], [x + s, 0, -15], '#b9bfc3', matt, 0.04); }
        if (row === 1) b.rod(3.1, 2.1, [x + 3.4, 1.05, -15.4], 'y', ['#d8bd86', '#9aa0a3', '#3a3f44'][i % 3]!, matt, 18, 0.5);
      }
    }
  }
}
