import type { Nature } from '../outside';
import { type BuildingKind, type BuildingLevel, type PlotView } from '../plots';
import { plotSize } from '../plan';
import { blend, type Builder, type Look, type Point } from './kit';
import { dark, glass, plastic, shiny, steel } from './looks';
import { museums } from './museum';
import { barrel, bollard, chimney, door, forklift, matt, pallet, pane, rollerDoor, roofUnit, solarRoof, tree, tyreStack, wallLamp, warm } from './props';
import { fuelPark, fuelPoint, fuelStation, washGantry, washHall, washPad } from './service';
import { addFreePlot, addSite } from './site';

/** Height of the concrete that buildings stand on. */
const base = 0.1;

const wall = { cream: '#f0e8d8', grey: '#d5dce1', white: '#f4f6f7' };
const plain: Look = { gloss: 0.2 };
const coat: Look = { gloss: 0.4 };

/** What one sees on a plot. Its middle is the origin, and its front looks along Z. */
export function addPlot(b: Builder, plot: PlotView, nature: Nature): void {
  const { kind, level, site } = plot;
  if (!kind) addFreePlot(b, nature);
  else if (site) addSite(b, { ...plot, kind, site }, nature);
  else if (level) addBuilding(b, kind, level, nature);
}

/** A finished building. */
export function addBuilding(b: Builder, kind: BuildingKind, level: BuildingLevel, nature: Nature): void {
  b.block([plotSize.width - 0.3, base + 0.2, plotSize.depth - 0.3], [0, -0.2, 0], '#a9b0b4', matt, 0.03);
  b.place([0, base, 0], {}, () => levels[kind][level - 1]!(b, nature));
}

const levels: Record<BuildingKind, ((b: Builder, nature: Nature) => void)[]> = {
  workshop: [garage, serviceHall, truckCentre],
  warehouse: [shed, dockHall, highBay],
  office: [cabin, officeHouse, headOffice],
  fuel: [fuelPoint, fuelStation, fuelPark],
  wash: [washPad, washGantry, washHall],
  museum: [museums[1], museums[2], museums[3]],
};

/** Walls with a darker foot. */
function hall(b: Builder, x: number, z: number, [w, h, d]: [number, number, number], colour: string, foot = '#7e8a94'): void {
  b.block([w, h, d], [x, 0, z], colour, plain, 0.05);
  b.block([w + 0.08, 0.5, d + 0.08], [x, 0, z], foot, matt, 0.03);
}

/** A flat roof with a coloured edge. */
function flatRoof(b: Builder, x: number, y: number, z: number, [w, d]: Point, colour: string): void {
  b.block([w + 0.3, 0.46, d + 0.3], [x, y - 0.18, z], colour, coat, 0.06);
  b.box([w - 0.25, 0.03, d - 0.25], [x, y + 0.275, z], '#87929b', matt);
}

// Workshop: orange

const orange = '#e8683a';

/** A spanner on a round sign. */
function workshopSign(b: Builder, x: number, y: number, z: number, size: number): void {
  b.rod(size, 0.14, [x, y, z], 'z', '#ffffff', { gloss: 0.4, glow: '#ffffff', glowPower: 0.25 }, 20);
  b.rod(size * 0.88, 0.05, [x, y, z + 0.07], 'z', '#2f3943', { gloss: 0.4 }, 20);
  b.place([x, y, z + 0.1], { z: 45 }, () => {
    const s = size;
    b.box([0.2 * s, 0.9 * s, 0.06], [0, -0.45 * s, 0], '#ffb81c', { gloss: 0.4, glow: '#ffb81c', glowPower: 0.5 });
    for (const end of [1, -1]) {
      for (const side of [1, -1]) {
        b.box([0.17 * s, 0.34 * s, 0.06], [side * 0.17 * s, end * 0.52 * s - 0.17 * s, 0], '#ffb81c', { gloss: 0.4, glow: '#ffb81c', glowPower: 0.5 });
      }
    }
  });
}

function garage(b: Builder): void {
  const [w, h, d] = [6.2, 3.9, 6];
  hall(b, -1.6, -1.6, [w, h, d], wall.cream);
  const gable: Point[] = [[-1.6 - w / 2, h - 0.05], [-1.6 + w / 2, h - 0.05], [-1.6, h + 1.55]];
  b.profile(gable, d - 0.02, wall.cream, plain, 0, -1.6);
  for (const side of [1, -1]) {
    b.place([-1.6 + side * 1.68, h + 0.72, -1.6], { z: side * -26.5 }, () => b.block([3.98, 0.2, d + 0.7], [0, -0.03, 0], orange, coat, 0.04));
  }
  rollerDoor(b, [-1.6, 0, 1.45], [4, 3.3], '#c8d2d9');
  workshopSign(b, -1.6, 4.45, 1.5, 0.62);
  pane(b, [1.52, 1.4, -1.8], [1.6, 1], 0.5, 90);
  wallLamp(b, [0.95, 3.55, 1.4], 5.5);
  pane(b, [-3, 1.4, -4.62], [1.4, 1], 0.5, 180);
  door(b, [-0.2, 0, -4.62], '#3f6c93', 180);
  tyreStack(b, [3.1, 0, 0.4], 4);
  tyreStack(b, [4.2, 0, 0.7], 2);
  barrel(b, [2.4, 0, -3.6], '#3d78b8');
  barrel(b, [3.1, 0, -3.9], '#c9402f');
  b.block([2.2, 0.9, 0.8], [4.1, 0, -2.2], '#8a633f', matt, 0.04);
}

function serviceHall(b: Builder): void {
  const [w, h, d] = [9, 5, 7.2];
  hall(b, -1.5, -1.6, [w, h, d], wall.cream);
  b.block([w + 0.06, 0.55, d + 0.06], [-1.5, 3.95, -1.6], orange, coat, 0.03);
  flatRoof(b, -1.5, h, -1.6, [w, d], '#57636e');
  rollerDoor(b, [-3.75, 0, 2.05], [3.7, 3.6], '#c8d2d9', 0.62);
  rollerDoor(b, [0.75, 0, 2.05], [3.7, 3.6], '#c8d2d9');
  hall(b, 4.5, -2.4, [3, 3, 5.6], wall.grey);
  b.block([3.3, 0.22, 5.9], [4.5, 3, -2.4], orange, coat, 0.04);
  door(b, [5.1, 0, 0.42], '#3f6c93');
  pane(b, [3.85, 1.3, 0.42], [0.9, 1], 0.7);
  b.block([4.6, 1.5, 0.3], [-1.5, h + 0.35, 1.7], '#2f3943', { gloss: 0.4 }, 0.05);
  workshopSign(b, -1.5, h + 1.1, 1.9, 0.62);
  for (const x of [-3, 0]) b.box([0.9, 0.16, 0.05], [x, h + 1, 1.87], '#ffffff', { gloss: 0.4, glow: '#ffffff', glowPower: 0.4 });
  roofUnit(b, [0.8, h + 0.25, -3.2]);
  chimney(b, [-4.6, h + 0.2, -4], 1.5);
  wallLamp(b, [-1.5, 4.55, 2.05], 7.5);
  for (const x of [-4.6, -2.5, -0.4, 1.7]) pane(b, [x, 2.2, -5.22], [1.5, 0.9], x < -2 ? 0.6 : 0.2, 180);
  door(b, [4.5, 0, -5.22], '#3f6c93', 180);
  pane(b, [-6.02, 1.6, -1.6], [2.6, 1], 0.6, -90);
  for (const x of [-5.9, -1.5, 2.95]) bollard(b, [x, 0, 2.7]);
  tyreStack(b, [5.5, 0, 2.1], 4);
  tyreStack(b, [4.4, 0, 2.3], 3);
  b.rod(0.75, 2.2, [4.6, 4, -2.4], 'x', '#e6eaed', coat, 14);
}

function truckCentre(b: Builder): void {
  const [w, h, d] = [12, 6, 7.6];
  hall(b, 0, -1.7, [w, h, d], wall.white);
  b.block([w + 0.06, 0.6, d + 0.06], [0, 4.4, -1.7], orange, coat, 0.03);
  b.block([w + 0.05, 0.16, d + 0.05], [0, 5.2, -1.7], orange, coat, 0.03);
  // A saw-tooth roof with windows, as on old factories
  for (const x of [-4, 0, 4]) {
    b.profile([[x - 2, h - 0.05], [x + 2, h - 0.05], [x + 2, h + 0.1], [x - 1.75, h + 1.75], [x - 2, h + 1.75]], d, '#5b6873', coat, 0.04, -1.7);
    b.box([0.06, 1.2, d - 0.8], [x - 2.02, h + 0.3, -1.7], '#bcd6e8', { ...glass, glow: warm, glowPower: 0.7 });
  }
  for (const [x, open] of [[-4, 0], [0, 0.7], [4, 0.45]] as const) {
    rollerDoor(b, [x, 0, 2.15], [3.2, 3.8], '#c8d2d9', open);
    for (const side of [-1, 1]) b.box([0.1, 0.02, 2.6], [x + side * 1.5, 0, 3.7], '#ffc22e', matt);
  }
  // Tower with the sign
  b.block([2.6, 11, 2.6], [-4.9, 0, -4], '#2f3943', { gloss: 0.4 }, 0.08);
  b.block([2.7, 0.5, 2.7], [-4.9, 10.6, -4], orange, coat, 0.06);
  workshopSign(b, -4.9, 9.2, -2.65, 1.05);
  chimney(b, [3.2, h + 0.4, -4.4], 2.3);
  chimney(b, [4.1, h + 0.2, -4.4], 2.1);
  for (const x of [-2, 2]) wallLamp(b, [x, 5.3, 2.1], 7.5);
  for (const x of [-6, -2, 2, 6]) bollard(b, [x, 0, 2.8]);
  tyreStack(b, [-5.8, 0, 5], 5);
  tyreStack(b, [-5.9, 0, 3.8], 3);
  for (const x of [-2.2, 0, 2.2, 4.4]) pane(b, [x, 2.4, -5.52], [1.6, 1], x > 1 ? 0.6 : 0.2, 180);
  for (const z of [-3.2, -0.6]) pane(b, [6.02, 2.4, z], [1.7, 1], 0.55, 90);
  // A small crane for engines
  b.box([0.18, 2.5, 0.18], [6.2, 0, 3.4], '#ffc22e', coat);
  b.box([0.18, 0.18, 1.9], [6.2, 2.4, 4.2], '#ffc22e', coat);
  b.box([0.05, 0.9, 0.05], [6.2, 1.5, 4.9], dark, steel);
  b.block([0.5, 0.7, 0.9], [6.2, 0.85, 4.9], '#8d979f', steel, 0.1);
}

// Warehouse: blue

const blue = '#3b7fcb';

/** Sheet metal walls with upright ribs. */
function metalHall(b: Builder, x: number, z: number, [w, h, d]: [number, number, number], colour: string): void {
  hall(b, x, z, [w, h, d], colour, '#8f9aa3');
  const rib = blend(colour, '#0c1118', 0.12);
  for (let at = -w / 2 + 0.5; at < w / 2; at += 0.75) b.box([0.12, h - 0.7, d + 0.1], [x + at, 0.5, z], rib, plain);
  for (let at = -d / 2 + 0.5; at < d / 2; at += 0.75) b.box([w + 0.1, h - 0.7, 0.12], [x, 0.5, z + at], rib, plain);
}

/** A raised loading door with its black frame and bumpers, and a number when there are several. */
function dock(b: Builder, x: number, z: number, number?: number): void {
  b.block([3.3, 3.6, 0.55], [x, 0.85, z + 0.22], '#262c33', plastic, 0.08);
  b.box([2.5, 2.7, 0.06], [x, 1.2, z + 0.49], '#f3f5f6', { gloss: 0.4 });
  for (const y of [1.85, 2.55, 3.25]) b.box([2.5, 0.05, 0.08], [x, y, z + 0.49], '#a9b4bc', plain);
  b.block([2.3, 0.18, 0.8], [x, 1.05, z + 0.62], '#59646e', steel, 0.03);
  for (const side of [-1, 1]) {
    b.block([0.3, 0.6, 0.3], [x + side * 1.35, 0.45, z + 0.62], '#17191c', matt, 0.04);
    b.box([0.14, 0.02, 3], [x + side * 1.7, 0, z + 2.4], '#ffffff', matt);
  }
  if (!number) return;
  b.block([0.66, 0.66, 0.1], [x, 4.6, z + 0.08], blue, coat, 0.03);
  for (let i = 0; i < number; i++) b.box([0.08, 0.36, 0.04], [x + (i - (number - 1) / 2) * 0.16, 4.75, z + 0.14], '#ffffff', { gloss: 0.4, glow: '#ffffff', glowPower: 0.4 });
}

function shed(b: Builder): void {
  const [w, h, d] = [7.2, 4.9, 5.6];
  metalHall(b, -1.4, -2, [w, h, d], '#cfe0ee');
  b.place([-1.4, h, -2], { x: 5 }, () => b.block([w + 0.7, 0.24, d + 0.9], [0, 0, 0], blue, coat, 0.05));
  dock(b, -2.7, 0.8);
  door(b, [0.9, 0, 0.88], blue);
  pane(b, [0.9, 3, 0.86], [1.2, 0.7], 0.6);
  wallLamp(b, [-0.55, 3.9, 0.85], 5.5);
  for (const x of [-3.4, -1.4, 0.6]) pane(b, [x, 3, -4.88], [1.3, 0.7], 0.45, 180);
  pallet(b, [3.6, 0, 0.3], 2, '#7fb2dd');
  pallet(b, [4.9, 0, -0.3], 1, '#7fb2dd');
  pallet(b, [3.8, 0, -1.6], 3, '#e0c08a');
}

function dockHall(b: Builder): void {
  const [w, h, d] = [11.6, 6, 7];
  metalHall(b, 0, -2, [w, h, d], '#d6e2ec');
  b.block([w + 0.18, 0.9, d + 0.18], [0, h - 1, -2], blue, coat, 0.04);
  flatRoof(b, 0, h, -2, [w, d], '#dfe5ea');
  dock(b, -3.9, 1.5, 1);
  dock(b, 0, 1.5, 2);
  door(b, [4.4, 0, 1.6], blue);
  b.block([2.6, 0.16, 1.5], [4.4, 2.7, 2.1], blue, coat, 0.04);
  pane(b, [4.4, 3.5, 1.6], [1.8, 0.8], 0.7);
  for (const x of [-4, -1.4, 1.2, 3.8]) pane(b, [x, 3.2, -5.6], [1.8, 0.8], x > 0 ? 0.6 : 0.15, 180);
  roofUnit(b, [-3.6, h + 0.25, -3.4], 1.2);
  roofUnit(b, [-1.2, h + 0.25, -3.4], 1.2);
  for (const x of [2.2, 4]) b.block([1.2, 0.4, 3.6], [x, h + 0.24, -2.4], '#a9cbe4', { ...glass, glow: warm, glowPower: 0.35 }, 0.1);
  wallLamp(b, [-1.95, 5.2, 1.5], 7);
  wallLamp(b, [2.4, 5.2, 1.5], 6);
  pallet(b, [2.6, 0, 3.9], 2, '#7fb2dd');
  forklift(b, [4.9, 0, 4], 160);
}

function highBay(b: Builder): void {
  // The tall store for pallets, in bands that get lighter towards the sky
  const [w, d] = [12.2, 5];
  const bands = ['#2f6db4', '#4a8bd0', '#74a9de', '#a5c8ea', '#d3e4f3'];
  bands.forEach((colour, i) => b.block([w, 2.2, d], [0, i * 2.18, -2.9], colour, plain, 0.03));
  for (let x = -w / 2 + 0.6; x < w / 2; x += 1.1) b.box([0.12, 10.6, d + 0.08], [x, 0.2, -2.9], '#28609f', plain);
  flatRoof(b, 0, 10.95, -2.9, [w, d], '#f4f6f7');
  solarRoof(b, [0, 11.2, -2.7], 8, 3);
  b.box([2.1, 2.1, 0.12], [-3.6, 7.2, -0.38], '#ffffff', { gloss: 0.4, glow: '#ffffff', glowPower: 0.3 }, { z: 45 });
  b.box([1.4, 1.4, 0.16], [-3.6, 7.55, -0.36], '#ffb81c', { gloss: 0.4, glow: '#ffb81c', glowPower: 0.6 }, { z: 45 });

  metalHall(b, 0, 0.7, [12.2, 5.4, 2.6], '#d6e2ec');
  b.block([12.4, 0.7, 2.8], [0, 5, 0.7], blue, coat, 0.04);
  dock(b, -4, 2, 1);
  dock(b, 0, 2, 2);
  dock(b, 4, 2, 3);
  for (const x of [-2, 2]) wallLamp(b, [x, 4.6, 2], 7);
  // Glass lift tower
  b.block([1.5, 12.2, 1.5], [5, 0, -0.2], '#eef2f5', plain, 0.05);
  b.box([0.9, 10, 0.06], [5, 1.6, 0.56], '#2c4257', { ...glass, glow: warm, glowPower: 0.6 });
  forklift(b, [2, 0, 4.4], 200);
  pallet(b, [5.6, 0, 4.8], 2, '#7fb2dd');
}

// Office: green

const green = '#2f9f86';

function flowerBox(b: Builder, x: number, z: number, w: number): void {
  b.block([w, 0.42, 0.6], [x, 0, z], '#8a633f', matt, 0.04);
  b.block([w - 0.16, 0.42, 0.5], [x, 0.36, z], '#5fa04f', matt, 0.14);
}

function cabin(b: Builder, nature: Nature): void {
  for (const x of [-4.2, 0.6]) for (const z of [-3.1, -0.9]) b.box([0.4, 0.35, 0.4], [x, 0, z], '#7e8a94', matt);
  b.block([6.6, 2.75, 3], [-1.8, 0.35, -2], wall.white, plain, 0.06);
  b.block([6.7, 0.3, 3.1], [-1.8, 0.35, -2], green, coat, 0.04);
  b.block([6.8, 0.22, 3.2], [-1.8, 3, -2], green, coat, 0.05);
  door(b, [0.6, 0.45, -0.46], green);
  pane(b, [-1.4, 1.4, -0.47], [1.3, 1], 0.7);
  pane(b, [-3.6, 1.4, -0.47], [1.6, 1], 0.7);
  for (const x of [-4, -1.9, 0.2]) pane(b, [x, 1.4, -3.53], [1.3, 0.9], x < -3 ? 0.15 : 0.6, 180);
  pane(b, [-5.13, 1.4, -2], [1.3, 0.9], 0.6, -90);
  for (const [i, y] of [0.12, 0.28].entries()) b.box([1.4, 0.16, 0.9 - i * 0.4], [0.6, y - 0.12, 0.1 - i * 0.2], '#9aa5ae', matt);
  b.block([0.9, 0.6, 0.4], [1.75, 1.9, -2.6], '#c9d0d5', plain, 0.05);
  b.rod(0.04, 2.6, [-4.4, 4.5, -2.9], 'y', '#8d979f', steel, 6);
  for (const y of [5, 5.4]) b.box([0.9, 0.05, 0.05], [-4.4, y, -2.9], '#8d979f', steel);
  wallLamp(b, [1.62, 2.55, -0.5], 5);
  flowerBox(b, -2.5, 0.1, 2.6);
  tree(b, [4.4, 0, -2.6], 0.95, 0, nature);
}

function officeHouse(b: Builder, nature: Nature): void {
  const [w, d] = [9.4, 5.6];
  hall(b, -0.9, -2.2, [w, 3.2, d], '#c4714f', '#8b4a34');
  b.block([w + 0.1, 3.1, d + 0.1], [-0.9, 3.15, -2.2], wall.white, plain, 0.05);
  b.block([w + 0.2, 0.2, d + 0.2], [-0.9, 3.05, -2.2], '#e6eaed', plain, 0.03);
  flatRoof(b, -0.9, 6.25, -2.2, [w, d], green);
  for (const x of [-4.4, -2.3, 2.6]) {
    pane(b, [x, 1.05, 0.62], [1.3, 1.35], 0.55);
    pane(b, [x, 4, 0.67], [1.4, 1.3], x > 0 ? 0.15 : 0.7);
  }
  pane(b, [0.2, 4, 0.67], [1.8, 1.3], 0.65);
  for (const x of [-4.4, -2.1, 0.2, 2.5]) {
    pane(b, [x, 1.05, -5.02], [1.3, 1.35], x > 0 ? 0.6 : 0.15, 180);
    pane(b, [x, 4, -5.07], [1.4, 1.3], x > 0 ? 0.2 : 0.65, 180);
  }
  for (const z of [-3.4, -1]) {
    pane(b, [-5.62, 1.05, z], [1.3, 1.35], 0.55, -90);
    pane(b, [-5.67, 4, z], [1.3, 1.3], 0.3, -90);
    pane(b, [3.82, 1.05, z], [1.3, 1.35], 0.55, 90);
    pane(b, [3.87, 4, z], [1.3, 1.3], 0.6, 90);
  }
  door(b, [0.2, 0, 0.63], green);
  b.block([2.8, 0.2, 1.7], [0.2, 2.6, 1.4], green, coat, 0.05);
  for (const x of [-0.9, 1.3]) b.rod(0.07, 2.6, [x, 1.3, 2.05], 'y', '#e6eaed', plain, 8);
  roofUnit(b, [-3.4, 6.5, -3.2]);
  b.rod(0.05, 2.2, [2.8, 7.5, -3.6], 'y', '#8d979f', steel, 6);
  wallLamp(b, [2.05, 2.75, 0.6], 5.5);
  flowerBox(b, -3.4, 1.2, 3.2);
  tree(b, [5.1, 0, -3.2], 1.1, 1, nature);
  tree(b, [5.1, 0, 0.8], 0.8, 0, nature);
}

function headOffice(b: Builder, nature: Nature): void {
  const [w, d, storey] = [8.8, 6, 2.75];
  b.block([w + 0.6, 3.1, d + 0.4], [0.9, 0, -2], '#39434d', plain, 0.05);
  for (let i = 0; i < 5; i++) {
    const y = i ? 3 + (i - 1) * storey : 0.15;
    const h = i ? storey - 0.55 : 2.6;
    if (i) b.block([w, storey - 0.4, d], [0.9, y, -2], '#33516b', glass, 0.05);
    for (let x = 0; x < 6; x++) {
      const lit = [0.75, 0.1, 0.6, 0.7, 0.05, 0.5, 0.65][(x * 3 + i * 5) % 7]!;
      const look: Look = { ...glass, glow: warm, glowPower: i ? lit : 0.75 };
      b.box([1.25, h - 0.2, 0.06], [0.9 + (x - 2.5) * 1.43, y + 0.12, i ? 1.02 : 1.22], '#3f6485', look);
      b.box([1.25, h - 0.2, 0.06], [0.9 + (x - 2.5) * 1.43, y + 0.12, i ? -5.02 : -5.22], '#3f6485', { ...look, glowPower: 0.75 - (look.glowPower ?? 0) });
      if (x < 4) b.box([0.06, h - 0.2, 1.2], [5.32 + (i ? 0 : 0.3), y + 0.12, -4.05 + x * 1.38], '#3f6485', look);
    }
    b.block([w + 0.36, 0.42, d + 0.36], [0.9, y + (i ? storey - 0.45 : 2.65), -2], wall.white, coat, 0.06);
  }
  const top = 3 + 4 * storey;
  // Stair tower with the sign of the game
  b.block([2.7, top + 2.4, 4.4], [-4.6, 0, -2.2], green, coat, 0.08);
  b.box([0.7, top - 1.5, 0.06], [-4.6, 1.4, 0.02], '#3f6485', { ...glass, glow: warm, glowPower: 0.6 });
  b.box([1.36, 1.36, 0.14], [-4.6, top + 0.36, 0.05], '#ffffff', { gloss: 0.4, glow: '#ffffff', glowPower: 0.4 }, { z: 45 });
  b.box([0.88, 0.88, 0.18], [-4.6, top + 0.6, 0.06], '#ffb81c', { gloss: 0.4, glow: '#ffb81c', glowPower: 0.8 }, { z: 45 });
  b.lamp([-4.6, top + 1.05, 0.5], 3, '#ffb347');
  // Roof garden and technology
  roofUnit(b, [3.6, top + 0.05, -3.6], 1.2);
  b.place([0, top + 0.05, 0], {}, () => {
    flowerBox(b, -0.6, -3.8, 3);
    tree(b, [-1.7, 0, -2.2], 0.62, 0, nature);
    tree(b, [0.6, 0, -2.4], 0.5, 1, nature);
  });
  b.block([3.6, 0.24, 2.2], [0.9, 2.75, 2.2], green, coat, 0.06);
  for (const x of [-0.6, 2.4]) b.rod(0.09, 2.75, [x, 1.375, 3], 'y', '#e6eaed', plain, 8);
  wallLamp(b, [3.6, 2.6, 1.2], 6);
  b.lightOnGround([0.9, 3.2], [6, 4], '#ffc879', 0.6, 0.12);
  for (const [i, colour] of ['#ffb81c', '#f4f6f7', green].entries()) {
    const x = -5.6 + i * 1.3;
    b.rod(0.06, 6, [x, 3, 4.2], 'y', '#dfe5ea', shiny, 6);
    b.box([1, 0.75, 0.04], [x + 0.53, 5.1, 4.2], colour, matt, { z: -5 });
  }
  tree(b, [5.4, 0, 3.6], 0.8, 0, nature);
  flowerBox(b, 3.4, 4.4, 2.4);
}
