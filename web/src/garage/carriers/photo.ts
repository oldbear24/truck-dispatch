import { Box3 } from 'three';
import type { Vec } from '../models/kit';
import { type Box, lens, type Look, project, type Size } from '../view/camera';
import { paintFlat } from '../view/flat';
import { randomOf, type Shot, shotOf, spoil } from '../view/photo';
import type { Stage } from '../view/Stage';
import { flatOf } from '../models/flatModel';
import { buildCarrier, createCarrier } from './build';
import type { CarrierKind, CarrierLook } from './look';

// The photo in the ad of a used train, plane or boat. They are too long for the places of the trucks, so each kind stands where it always does:
// on an old siding, on a grass airfield, or on the river.

/** What one can see from outside, without the names of its owner. The seller says nothing about the rest, and the picture must not give it away. */
export function carrierFromOutside({ condition, ...look }: CarrierLook): CarrierLook {
  return { ...look, name: '', company: '', loads: [], ...(condition?.hull !== undefined && { condition: { hull: condition.hull } }) };
}

interface Scene { sky: readonly [string, string]; far: string; trees: string; ground: string; light: Shot['place']['light']['cast'] }
const scenes: Record<CarrierKind, readonly Scene[]> = {
  train: [
    { sky: ['#8fb4d3', '#e6e4d6'], far: '#8a9a86', trees: '#55694a', ground: '#8c8a5c', light: ['#ffd9a0', 0.1] },
    { sky: ['#a9b3ba', '#d9dad6'], far: '#8d9691', trees: '#5b6657', ground: '#7d7a5f', light: ['#cfd8e0', 0.12] },
  ],
  plane: [
    { sky: ['#6fa5d6', '#dfe9ea'], far: '#86a08d', trees: '#4f6b48', ground: '#7c9a55', light: ['#ffe3ab', 0.09] },
    { sky: ['#c2a98f', '#f0d6ac'], far: '#9b8d84', trees: '#5d5c49', ground: '#8f8f57', light: ['#ffbd7a', 0.16] },
  ],
  ship: [
    { sky: ['#93aec2', '#dfe4e4'], far: '#7d98a8', trees: '#6b8a99', ground: '#4f7488', light: ['#d6e2e6', 0.1] },
  ],
  boat: [
    { sky: ['#93aec2', '#e3e3da'], far: '#8b9c93', trees: '#4f664b', ground: '#64808a', light: ['#d6e2e6', 0.1] },
    { sky: ['#7fabd0', '#f0e3c5'], far: '#8fa08f', trees: '#566c49', ground: '#5c7f92', light: ['#ffe0aa', 0.1] },
  ],
};

const isAfloat = (kind: CarrierKind): boolean => kind === 'boat' || kind === 'ship';
/** How the seller holds the phone. The same ad always has the same photo. */
function lookFor(kind: CarrierKind, ad: number): Look {
  const random = randomOf(ad * 3 + 11);
  const side = random() < 0.5 ? -1 : 1;
  return { around: side * (isAfloat(kind) ? 34 + random() * 14 : 32 + random() * 16), above: 4.5 + random() * 3, zoom: isAfloat(kind) ? 1.18 : 1.02 };
}

export function paintCarrierPhoto(canvas: HTMLCanvasElement, stage: Stage | null, seller: CarrierLook, ad: number, size: Size): void {
  const carrier = carrierFromOutside(seller);
  const look = lookFor(carrier.kind, ad);
  const small = { width: Math.round(size.width * 0.72), height: Math.round(size.height * 0.72) };
  const sheet = Object.assign(document.createElement('canvas'), small);
  let box: Box;
  if (stage) {
    stage.put(createCarrier(carrier));
    stage.setFloor(false);
    stage.model!.setLamps(0);
    stage.resize(small, 1);
    stage.draw({ look });
    sheet.getContext('2d')!.drawImage(stage.renderer.domElement, 0, 0);
    box = stage.box;
  } else {
    const kit = buildCarrier(carrier, true);
    const { min, max } = new Box3().setFromArray(kit.body.position);
    box = { min: min.toArray(), max: max.toArray() };
    const { shape } = flatOf(kit);
    paintFlat(sheet, shape, look, small);
    shape.dispose();
  }
  const list = scenes[carrier.kind];
  const scene = list[ad % list.length]!;
  const shot = shotOf(ad);
  const film = Object.assign(document.createElement('canvas'), small);
  const pen = film.getContext('2d')!;
  pen.save();
  // Crooked, as a phone is held. A little larger, so that no corner stays empty.
  pen.translate(small.width / 2, small.height / 2);
  pen.rotate((shot.roll * 0.6 * Math.PI) / 180);
  pen.scale(1.07, 1.07);
  pen.translate(-small.width / 2, -small.height / 2);
  paintLand(pen, carrier.kind, scene, look, box, small, randomOf(ad + 5));
  pen.drawImage(sheet, 0, 0);
  if (isAfloat(carrier.kind)) paintWater(pen, scene, look, box, small, randomOf(ad + 9));
  pen.restore();
  Object.assign(canvas, size);
  const out = canvas.getContext('2d', { willReadFrequently: true })!;
  out.imageSmoothingQuality = 'medium';
  out.drawImage(film, 0, 0, size.width, size.height);
  spoil(out, { ...shot, place: { ...shot.place, id: carrier.kind, light: { ...shot.place.light, cast: scene.light } } }, size, randomOf(ad + 3));
}

type Pen = CanvasRenderingContext2D;
const horizonOf = ({ above }: Look, height: number): number => height / 2 - ((height / 2) * Math.tan((above * Math.PI) / 180)) / Math.tan(((lens / 2) * Math.PI) / 180);

/** The sky, hills and trees far away, and the ground with what belongs there. */
function paintLand(pen: Pen, kind: CarrierKind, scene: Scene, look: Look, box: Box, size: Size, random: () => number): void {
  const { width, height } = size;
  const horizon = horizonOf(look, height);
  const sky = pen.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, scene.sky[0]);
  sky.addColorStop(1, scene.sky[1]);
  pen.fillStyle = sky;
  pen.fillRect(-width, -height, width * 3, height + horizon);
  pen.fillStyle = 'rgb(255 255 255 / 0.28)';
  for (let i = 0; i < 9; i++) { pen.beginPath(); pen.ellipse(random() * width, horizon * (0.1 + random() * 0.55), width * (0.05 + random() * 0.12), height * (0.006 + random() * 0.016), 0, 0, 7); pen.fill(); }
  const bumps = (colour: string, count: number, high: number, wide: number) => {
    pen.fillStyle = colour;
    for (let i = -1; i <= count; i++) { pen.beginPath(); pen.ellipse(((i + random()) / count) * width, horizon + 2, (width / count) * wide, height * high * (0.5 + random() * 0.7), 0, 0, 7); pen.fill(); }
  };
  bumps(scene.far, 5, 0.075, 1.3);
  bumps(scene.trees, 34, 0.036, 0.9);
  const ground = pen.createLinearGradient(0, horizon, 0, height);
  ground.addColorStop(0, scene.sky[1]);
  ground.addColorStop(0.12, scene.ground);
  ground.addColorStop(1, scene.ground);
  pen.fillStyle = scene.ground;
  pen.fillRect(-width, horizon, width * 3, height * 2);
  pen.globalAlpha = 0.55;
  pen.fillStyle = ground;
  pen.fillRect(-width, horizon, width * 3, height * 2);
  pen.globalAlpha = 1;

  const at = (x: number, z: number) => project([x, 0, z] as Vec, look, box, size);
  const path = (spots: readonly (readonly [number, number])[], fill: string) => {
    const seen = spots.map(([x, z]) => at(x, z)).filter(([, , deep]) => deep > 2);
    if (seen.length < 3) return;
    pen.fillStyle = fill;
    pen.beginPath();
    for (const [x, y] of seen) pen.lineTo(x, y);
    pen.fill();
  };
  const strip = (from: number, to: number, z0: number, z1: number, fill: string, step = 4) => {
    const xs = Array.from({ length: Math.ceil((to - from) / step) + 1 }, (_, i) => Math.min(to, from + i * step)).filter((x) => at(x, z0)[2] > 2 && at(x, z1)[2] > 2);
    path([...xs.map((x) => [x, z0] as const), ...xs.toReversed().map((x) => [x, z1] as const)], fill);
  };
  if (kind === 'train') {
    for (const z of [0, -Math.sign(look.around) * 5]) {
      strip(-400, 60, z - 1.9, z + 1.9, '#938b7d');
      for (let x = -70; x < 40; x += 0.9) strip(x, x + 0.28, z - 1.3, z + 1.3, '#5f5348', 0.28);
      for (const rail of [-0.75, 0.75]) strip(-400, 60, z + rail - 0.05, z + rail + 0.05, z ? '#7b5b46' : '#a89c8e');
    }
  } else if (kind === 'plane') {
    strip(-34, 34, -26, 26, '#b9b6a8');
    for (let x = -34; x <= 34; x += 8.5) strip(x, x + 0.12, -26, 26, '#8f8c80', 0.12);
    for (let z = -26; z <= 26; z += 8.7) strip(-34, 34, z, z + 0.12, '#8f8c80');
  }
  if (!isAfloat(kind)) {
    // Dry grass
    for (let i = 0; i < 260; i++) {
      const y = horizon + 6 + random() ** 1.5 * (height - horizon);
      const near = (y - horizon) / (height - horizon);
      pen.strokeStyle = random() < 0.5 ? 'rgb(40 50 20 / 0.28)' : 'rgb(235 225 160 / 0.25)';
      pen.lineWidth = 0.6 + near * 1.4;
      const x = random() * width;
      pen.beginPath();
      pen.moveTo(x, y);
      pen.lineTo(x + (random() - 0.5) * 8 * near, y - 2 - near * 9);
      pen.stroke();
    }
  }
}

/** The river over everything of the boat that is below it, with small waves. */
function paintWater(pen: Pen, scene: Scene, look: Look, box: Box, size: Size, random: () => number): void {
  const { width, height } = size;
  const { min, max } = box;
  const at = (x: number, z: number) => project([x, 0, z] as Vec, look, box, size);
  const near = look.around > 0 ? max[2] : min[2];
  const far = -near;
  // The side that one sees, and the front of it
  const edge = [at(min[0], near), at(min[0] + 4, near), at(max[0] - 9, near), at(max[0] - 3, near * 0.72), at(max[0] - 0.5, 0), at(max[0] - 3, far * 0.72)];
  const isLeft = edge[0]![0] < edge.at(-1)![0];
  pen.fillStyle = scene.ground;
  pen.beginPath();
  for (const [x, y] of edge) pen.lineTo(x, y);
  pen.lineTo(isLeft ? width * 2 : -width, edge.at(-1)![1]);
  pen.lineTo(isLeft ? width * 2 : -width, height * 2);
  pen.lineTo(isLeft ? -width : width * 2, height * 2);
  pen.lineTo(isLeft ? -width : width * 2, edge[0]![1]);
  pen.fill();
  // It is dark beside the hull
  for (const [i, deep] of [[0, 0.1], [1, 0.07], [2, 0.05]] as const) {
    pen.fillStyle = `rgb(20 34 42 / ${0.3 - i * 0.07})`;
    pen.beginPath();
    for (const [x, y] of edge) pen.lineTo(x, y);
    for (const [x, y] of edge.toReversed()) pen.lineTo(x, y + height * deep * (x === edge[0]![0] ? 0.5 : 1));
    pen.fill();
  }
  const horizon = horizonOf(look, height);
  for (let i = 0; i < 230; i++) {
    const y = horizon + 3 + random() ** 1.6 * (height - horizon);
    const size1 = (y - horizon) / (height - horizon);
    const x = random() * width;
    if (y < Math.max(...edge.map(([, e]) => e)) && y > horizon + 8 && size1 < 0.3) continue;
    pen.fillStyle = random() < 0.55 ? 'rgb(255 255 255 / 0.13)' : 'rgb(15 32 42 / 0.16)';
    pen.beginPath();
    pen.ellipse(x, y, 4 + size1 * 30 * random(), 0.6 + size1 * 1.6, 0, 0, 7);
    pen.fill();
  }
}
