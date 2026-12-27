import type { Vehicle } from '../catalogue/vehicles';
import { limitLook, type Look, start } from './camera';
import { recallLevel } from './device';
import type { Stage } from './Stage';

export interface PictureOptions {
  trailer?: Vehicle | null;
  /** In points. Ask for twice the size on the page for sharp pictures. */
  width?: number;
  height?: number;
  look?: Partial<Look>;
  /** The dark floor of the view. Without it only the shadow is there, so that a landscape can lie behind it. */
  hasFloor?: boolean;
  areLampsOn?: boolean;
}

/** All pictures share one stage, which goes away when nobody has asked for a while. */
let stage: Promise<Stage> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let line: Promise<unknown> = Promise.resolve();
const keepFor = 10_000;

const known = new Map<string, Promise<string>>();
const mostKnown = 200;

/**
 * A small still picture of a vehicle for lists and postcards, as an address for an image. Its background is clear. The
 * same picture is made only once.
 *
 *     const src = await vehiclePicture({ model: 'flea' }, { width: 240, height: 160 });
 */
export function vehiclePicture(vehicle: Vehicle, options: PictureOptions = {}): Promise<string> {
  const key = JSON.stringify([vehicle, options]);
  let picture = known.get(key);
  if (!picture) {
    // One after the other, so that a long list does not stop the page.
    picture = line.then(() => new Promise((done) => setTimeout(done))).then(() => draw(vehicle, options));
    line = picture.catch(() => {});
    picture.catch(() => known.delete(key));
    known.set(key, picture);
    if (known.size > mostKnown) known.delete(known.keys().next().value!);
  }
  return picture;
}

async function draw(vehicle: Vehicle, { trailer, width = 320, height = 200, look: wish, hasFloor = false, areLampsOn = true }: PictureOptions): Promise<string> {
  const look = limitLook({ ...start, ...wish });
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  try {
    if (recallLevel() === 'still') throw new Error('This device draws without 3D.');
    clearTimeout(timer);
    stage ??= import('./Stage').then(({ Stage }) => new Stage(undefined));
    const current = await stage;
    await document.fonts.load('700 20px "Sofia Sans Semi Condensed Variable"', 'Až').catch(() => {});
    if (current.renderer.getContext().isContextLost()) throw new Error('The graphics card is busy.');
    current.show(vehicle, trailer);
    current.setFloor(hasFloor);
    current.model!.setLamps(areLampsOn ? 1 : 0);
    current.resize({ width, height }, 1);
    current.draw({ look });
    canvas.getContext('2d')!.drawImage(current.renderer.domElement, 0, 0);
    timer = setTimeout(close, keepFor);
  } catch {
    close();
    const [{ createFlatModel }, { paintFlat }] = await Promise.all([import('../models/flatModel'), import('./flat')]);
    const { shape } = createFlatModel(vehicle, trailer);
    paintFlat(canvas, shape, look, { width, height });
    shape.dispose();
  }
  return canvas.toDataURL('image/webp', 0.9);
}

function close(): void {
  clearTimeout(timer);
  stage?.then((s) => s.dispose(), () => {});
  stage = null;
}
