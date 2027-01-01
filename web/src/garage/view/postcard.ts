import type { Mesh, MeshLambertMaterial } from 'three';
import type { Vehicle } from '../catalogue/vehicles';
import { createFlatModel, flatOf } from '../models/flatModel';
import { type Sight, sights } from '../models/sights';
import type { OwnLook } from '../own';
import { phoneLens, type Size } from './camera';
import { paintFlat } from './flat';
import { buildPlace, createPlace, type View } from './photo';
import type { Stage } from './Stage';

/** The own van in front of a special place. */
export function viewOf(sight: Sight): View {
  return { place: sight, around: sight.around, aside: sight.aside, roll: 0, eye: 2.3, slant: 0, back: 1.75 };
}

export function paintSky(pen: CanvasRenderingContext2D, { light: { sky } }: Sight, { width, height }: Size): void {
  const colours = pen.createLinearGradient(0, 0, 0, height * 0.66);
  colours.addColorStop(0, sky[0]);
  colours.addColorStop(1, sky[1]);
  pen.fillStyle = colours;
  pen.fillRect(0, 0, width, height);
}

/** Who stands in front of the place: a van, or the small car of the owner, for which the caller brings its builders. */
export type Posing = Vehicle | { look: OwnLook; build: typeof import('../own') };

/** Paints a postcard on a canvas. Without a stage, it is a flat drawing of the same place. */
export function paintPostcard(canvas: HTMLCanvasElement, stage: Stage | null, vehicle: Posing, id: string, size: Size): void {
  const sight = sights.find((s) => s.id === id)!;
  Object.assign(canvas, size);
  const pen = canvas.getContext('2d')!;
  paintSky(pen, sight, size);
  if (!stage) return drawFlat(pen, vehicle, sight, size);
  const place = createPlace({ place: sight }, 1);
  try {
    if ('build' in vehicle) stage.put(vehicle.build.createOwn(vehicle.look));
    else stage.show(vehicle);
    stage.shoot(viewOf(sight), place, size);
    pen.drawImage(stage.renderer.domElement, 0, 0);
  } finally {
    const { geometry, material } = place.children[0] as Mesh;
    geometry.dispose();
    (material as MeshLambertMaterial).dispose();
  }
}

/** The same shapes without 3D: what is far away comes first, and what lies on the ground before everything that stands on it. */
function drawFlat(pen: CanvasRenderingContext2D, vehicle: Posing, sight: Sight, size: Size): void {
  const { width, height } = size;
  const { eye, back = 1 } = viewOf(sight);
  // About where the camera of the stage stands for a van
  const [away, aim] = [7.3 * back, 1.25];
  const [lean, long] = [Math.atan2(eye - aim, away), height / 2 / Math.tan((phoneLens / 2) * (Math.PI / 180))];
  const [middle, centre] = [width * (0.5 - sight.aside[0]), height * (0.5 - sight.aside[1])];
  const { position, color, normal, index } = buildPlace({ place: sight }, 1).body;
  const [sx, sy, sz] = sight.light.sun[2];
  const far = Math.hypot(sx, sy, sz);
  const faces: { order: number; colour: string; points: [number, number][] }[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i]!, index[i + 1]!, index[i + 2]!];
    const seen = corners.map((k) => {
      const [x, y, z] = [position[k * 3]!, position[k * 3 + 1]! - eye, away - position[k * 3 + 2]!];
      return [x, y * Math.cos(lean) + z * Math.sin(lean), Math.max(0.6, z * Math.cos(lean) - y * Math.sin(lean))] as const;
    });
    if (seen.every(([, , deep]) => deep <= 0.6)) continue;
    const k = corners[0]!;
    const lit = Math.max(0, (normal[k * 3]! * sx + normal[k * 3 + 1]! * sy + normal[k * 3 + 2]! * sz) / far);
    const shade = 0.62 + 0.42 * lit;
    const colour = `rgb(${[0, 1, 2].map((c) => Math.round(255 * Math.min(1, (color[k * 3 + c]! * shade) ** (1 / 2.2)))).join(' ')})`;
    const isGround = corners.every((c) => position[c * 3 + 1]! < 0.12);
    faces.push({ order: isGround ? Infinity : seen.reduce((sum, s) => sum + s[2], 0), colour, points: seen.map(([x, y, deep]) => [middle + (x / deep) * long, centre - (y / deep) * long]) });
  }
  // Those on the ground keep their order.
  faces.sort((a, b) => (a.order === b.order ? 0 : b.order - a.order));
  pen.lineWidth = 0.7;
  for (const { colour, points } of faces) {
    pen.fillStyle = pen.strokeStyle = colour;
    pen.beginPath();
    for (const [x, y] of points) pen.lineTo(x, y);
    pen.closePath();
    pen.fill();
    pen.stroke();
  }
  const sheet = document.createElement('canvas');
  const { shape } = 'build' in vehicle ? flatOf(vehicle.build.buildOwn(vehicle.look)) : createFlatModel(vehicle);
  paintFlat(sheet, shape, { around: sight.around, above: 7, zoom: 0.82 }, size);
  shape.dispose();
  const part = 0.62;
  pen.drawImage(sheet, middle - (width * part) / 2, centre - (height * part) / 2, width * part, height * part);
}
