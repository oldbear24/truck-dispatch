import type { CarLook } from '../cars/look';
import type { CarrierLook } from '../carriers/look';
import type { Vehicle } from '../catalogue/vehicles';
import { limitLook, type Look, project, type Size, start } from './camera';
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
export const vehiclePicture = (vehicle: Vehicle, options: PictureOptions = {}): Promise<string> => once(JSON.stringify([vehicle, options]), () => draw(vehicle, options));

/** The same for a locomotive, a plane or a boat. */
export const carrierPicture = (look: CarrierLook, options: Omit<PictureOptions, 'trailer'> = {}): Promise<string> => once(JSON.stringify(['carrier', look, options]), () => draw({ own: look }, options));

/** The same for the small car of the owner. */
export const carPicture = (look: CarLook, options: Omit<PictureOptions, 'trailer'> = {}): Promise<string> => once(JSON.stringify(['car', look, options]), () => draw({ own: look }, options));

/**
 * The photo in the ad of a used truck, as if its seller had taken it with an old phone. The same ad always has the same one. Only what one
 * can see from outside is on it, so it says nothing about the engine or the brakes, even if they are told here. Give it a `plate` from the
 * country of the seller, see `inventedPlate`.
 */
export const usedPicture = (vehicle: Vehicle, ad: number, size: Size = { width: 480, height: 320 }): Promise<string> =>
  once(JSON.stringify(['ad', ad, vehicle, size]), () => takePhoto(vehicle, ad, size));

/** The same for a used train, plane or boat. */
export const usedCarrierPicture = (look: CarrierLook, ad: number, size: Size): Promise<string> =>
  once(JSON.stringify(['carrier ad', ad, look, size]), () => takeCarrierPhoto(look, ad, size));

/** A postcard: the van in front of a special place, see `sights`. */
export const postcardPicture = (vehicle: Vehicle | { car: CarLook }, place: string, size: Size): Promise<string> =>
  once(JSON.stringify(['card', place, vehicle, size]), () => takePostcard(vehicle, place, size));

function once(key: string, make: () => Promise<string>): Promise<string> {
  let picture = known.get(key);
  if (!picture) {
    // One after the other, so that a long list does not stop the page.
    picture = line.then(() => new Promise((done) => setTimeout(done))).then(make);
    line = picture.catch(() => {});
    picture.catch(() => known.delete(key));
    known.set(key, picture);
    if (known.size > mostKnown) known.delete(known.keys().next().value!);
  }
  return picture;
}

async function draw(what: Vehicle | { own: CarrierLook | CarLook }, { trailer, width = 320, height = 200, look: wish, hasFloor = false, areLampsOn = true }: PictureOptions): Promise<string> {
  const look = limitLook({ ...start, ...wish });
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  try {
    if (recallLevel() === 'still') throw new Error('This device draws without 3D.');
    const made = 'own' in what ? (await import('../own')).createOwn(what.own) : null;
    const current = await openStage();
    if (made) current.put(made);
    else current.show(what as Vehicle, trailer);
    current.setFloor(hasFloor);
    current.model!.setLamps(areLampsOn ? 1 : 0);
    current.resize({ width, height }, 1);
    current.draw({ look });
    canvas.getContext('2d')!.drawImage(current.renderer.domElement, 0, 0);
    timer = setTimeout(close, keepFor);
  } catch {
    close();
    const [{ createFlatModel, flatOf }, { paintFlat }] = await Promise.all([import('../models/flatModel'), import('./flat')]);
    const { shape } = 'own' in what ? flatOf((await import('../own')).buildOwn(what.own)) : createFlatModel(what, trailer);
    paintFlat(canvas, shape, look, { width, height });
    shape.dispose();
  }
  return canvas.toDataURL('image/webp', 0.9);
}

/** Only the blanket over a truck from a barn, as the view shows it at first, on a clear background. Null for a device without 3D. */
export async function blanketPicture(vehicle: Vehicle, size: Size): Promise<string | null> {
  if (recallLevel() === 'still') return null;
  const [current, { blanketRoom }, { frameOf }] = await Promise.all([openStage(), import('../models/found'), import('../models/tractors')]);
  const look = start;
  current.show({ ...vehicle, barn: { isCovered: true, done: [] } });
  current.setFloor(false);
  current.model!.setLamps(0);
  current.resize(size, 1);
  current.draw({ look });
  const canvas = document.createElement('canvas');
  Object.assign(canvas, size);
  const pen = canvas.getContext('2d')!;
  const { min, max } = blanketRoom(vehicle.model);
  const { steer } = frameOf(vehicle.model);
  // What stands out of it stays where it is, so the picture ends at the outline of its room.
  const corners = Array.from({ length: 8 }, (_, i) => project([(i & 1 ? max : min)[0] + steer, (i & 2 ? max : min)[1], (i & 4 ? max : min)[2]], look, current.box, size));
  pen.beginPath();
  for (const [x, y] of hull(corners.map(([x, y]) => [x, y]))) pen.lineTo(x, y);
  pen.clip();
  pen.drawImage(current.renderer.domElement, 0, 0);
  timer = setTimeout(close, keepFor);
  return canvas.toDataURL('image/webp', 0.9);
}

/** The same for a great find: only its cloth, seen from where the view begins. */
export async function coverPicture(carrier: CarrierLook, size: Size, look: Look): Promise<string | null> {
  if (recallLevel() === 'still') return null;
  const [current, { createCover }] = await Promise.all([openStage(), import('../carriers/build')]);
  current.put(createCover(carrier));
  current.setFloor(false);
  current.model!.setLamps(0);
  current.resize(size, 1);
  current.draw({ look });
  const canvas = Object.assign(document.createElement('canvas'), size);
  canvas.getContext('2d')!.drawImage(current.renderer.domElement, 0, 0);
  timer = setTimeout(close, keepFor);
  return canvas.toDataURL('image/webp', 0.9);
}

/** The outline around some points, without those inside. */
export function hull(points: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  const sorted = points.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: typeof sorted) => {
    const line: (readonly [number, number])[] = [];
    for (const p of list) {
      while (line.length > 1) {
        const [a, b] = line.slice(-2) as [(typeof line)[0], (typeof line)[0]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        line.pop();
      }
      line.push(p);
    }
    return line.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

async function takePhoto(vehicle: Vehicle, ad: number, size: Size): Promise<string> {
  const { paintPhoto } = await import('./photo');
  const canvas = document.createElement('canvas');
  try {
    if (recallLevel() === 'still') throw new Error('This device draws without 3D.');
    paintPhoto(canvas, await openStage(), vehicle, ad, size);
    timer = setTimeout(close, keepFor);
  } catch {
    close();
    paintPhoto(canvas, null, vehicle, ad, size);
  }
  return canvas.toDataURL('image/webp', 0.72);
}

async function takeCarrierPhoto(look: CarrierLook, ad: number, size: Size): Promise<string> {
  const { paintCarrierPhoto } = await import('../carriers/photo');
  const canvas = document.createElement('canvas');
  try {
    if (recallLevel() === 'still') throw new Error('This device draws without 3D.');
    paintCarrierPhoto(canvas, await openStage(), look, ad, size);
    timer = setTimeout(close, keepFor);
  } catch {
    close();
    paintCarrierPhoto(canvas, null, look, ad, size);
  }
  return canvas.toDataURL('image/webp', 0.72);
}

async function takePostcard(given: Vehicle | { car: CarLook }, place: string, size: Size): Promise<string> {
  const { paintPostcard } = await import('./postcard');
  const vehicle = 'car' in given ? { look: given.car, build: await import('../own') } : given;
  const canvas = document.createElement('canvas');
  try {
    if (recallLevel() === 'still') throw new Error('This device draws without 3D.');
    paintPostcard(canvas, await openStage(), vehicle, place, size);
    timer = setTimeout(close, keepFor);
  } catch {
    close();
    paintPostcard(canvas, null, vehicle, place, size);
  }
  return canvas.toDataURL('image/webp', 0.85);
}

/** The shared stage, with the letters for the name plates. */
async function openStage(): Promise<Stage> {
  clearTimeout(timer);
  stage ??= import('./Stage').then(({ Stage }) => new Stage(undefined));
  const current = await stage;
  await document.fonts.load('700 20px "Sofia Sans Semi Condensed Variable"', 'Až').catch(() => {});
  if (current.renderer.getContext().isContextLost()) throw new Error('The graphics card is busy.');
  return current;
}

function close(): void {
  clearTimeout(timer);
  stage?.then((s) => s.dispose(), () => {});
  stage = null;
}
