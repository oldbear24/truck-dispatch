import type { Mesh, MeshLambertMaterial } from 'three';
import type { Vehicle } from '../catalogue/vehicles';
import { type Sight, sights } from '../models/sights';
import type { Size } from './camera';
import { createPlace, type View } from './photo';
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

/** Paints a postcard on a canvas. */
export function paintPostcard(canvas: HTMLCanvasElement, stage: Stage, vehicle: Vehicle, id: string, size: Size): void {
  const sight = sights.find((s) => s.id === id)!;
  Object.assign(canvas, size);
  const pen = canvas.getContext('2d')!;
  paintSky(pen, sight, size);
  const place = createPlace({ place: sight }, 1);
  try {
    stage.show(vehicle);
    stage.shoot(viewOf(sight), place, size);
    pen.drawImage(stage.renderer.domElement, 0, 0);
  } finally {
    const { geometry, material } = place.children[0] as Mesh;
    geometry.dispose();
    (material as MeshLambertMaterial).dispose();
  }
}
