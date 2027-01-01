import { DoubleSide, FrontSide, Group, Mesh, MeshLambertMaterial } from 'three';
import { fittedOn } from '../catalogue/rules';
import type { Vehicle } from '../catalogue/vehicles';
import { inventedPlate } from '../../plates/plate';
import { createFlatModel } from '../models/flatModel';
import { Kit } from '../models/kit';
import { type Place, type SellersPlace, sellersPlaces } from '../models/places';
import type { Size } from './camera';
import { paintFlat } from './flat';
import type { Stage } from './Stage';

// Photos for the ads of used trucks, as if a seller had taken them with an old phone. The number of the ad decides everything.

/** The same numbers from 0 to 1 every time for one ad. */
export function randomOf(seed: number): () => number {
  let state = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5bf03635) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Edge = 'left' | 'right';
/** How the camera looks at a vehicle in a place. */
export interface View {
  place: Place;
  /** Degrees around the vehicle, as in the garage. */
  around: number;
  /** How crooked the picture is, in degrees. */
  roll: number;
  /** How far the phone is above the ground, in metres. */
  eye: number;
  /** How far the vehicle is from the middle of the picture, as a part of its width and height. */
  aside: readonly [number, number];
  /** Degrees between the picture and what is behind the vehicle. */
  slant: number;
  /** So many times as far away as needed for the whole vehicle. */
  back?: number;
}
export interface Shot extends View {
  place: SellersPlace;
  /** In which lower or upper corner the thumb of the seller is, and how far it reaches in, or null. */
  thumb: { edge: Edge; isAbove: boolean; reach: number } | null;
}

/** Ads that come after each other have different places. */
export function shotOf(ad: number): Shot {
  const random = randomOf(ad);
  const between = (from: number, to: number) => from + random() * (to - from);
  const place = sellersPlaces[((ad % sellersPlaces.length) + sellersPlaces.length) % sellersPlaces.length]!;
  const side = random() < 0.5 ? -1 : 1;
  const [around, roll, eye] = [side * between(30, 48), (random() < 0.5 ? -1 : 1) * between(1.6, 4.6), between(1.45, 1.75)];
  const [aside, slant] = [[between(-0.045, 0.045), between(-0.03, 0.05)] as const, between(-11, 11)];
  const thumb = random() < 0.62 ? { edge: random() < 0.5 ? 'left' as const : 'right' as const, isAbove: random() < 0.35, reach: between(0.75, 1.1) } : null;
  return { place, around, roll, eye, aside, slant, thumb };
}

/** What one can see from outside, with the old number plate of the seller. The seller says nothing about the rest, and the picture must not give it away. */
export function seenFromOutside({ model, parts, paint, dirt, condition, sign, plate }: Vehicle, ad: number): Vehicle {
  return { model, plate: plate ?? inventedPlate('CZ', ad), ...(parts && { parts }), ...(paint && { paint }), ...(dirt !== undefined && { dirt }), ...(sign && { sign }), ...(condition?.body !== undefined && { condition: { body: condition.body } }) };
}

/** Another name on the plate in the window than the one that its new owner will give it. */
const withoutName = (vehicle: Vehicle): Vehicle => (fittedOn(vehicle).plate ? { ...vehicle, parts: { ...vehicle.parts, plate: null } } : vehicle);

export function buildPlace({ place }: Pick<View, 'place'>, seed: number): Kit {
  const b = new Kit();
  b.box([190, 0.02, 120], [0, -0.022, -10], place.ground, { gloss: 0 });
  place.build(b, randomOf(seed + 7));
  return b;
}

/** The place behind the vehicle, with the camera on the side of +Z. */
export function createPlace(shot: Pick<View, 'place'>, seed: number): Group {
  const b = buildPlace(shot, seed);
  // Blades of grass have only one side.
  const mesh = new Mesh(b.body.build(), new MeshLambertMaterial({ vertexColors: true, side: DoubleSide, shadowSide: FrontSide }));
  mesh.receiveShadow = true;
  return new Group().add(mesh);
}

/** Paints the photo on a canvas. Without a stage, everything is a flat drawing. */
export function paintPhoto(canvas: HTMLCanvasElement, stage: Stage | null, seller: Vehicle, ad: number, { width, height }: Size): void {
  const vehicle = withoutName(seenFromOutside(seller, ad));
  const shot = shotOf(ad);
  const { light } = shot.place;
  // Few points and a lens that is not clean
  const small = { width: Math.round(width * 0.72), height: Math.round(height * 0.72) };
  const film = Object.assign(document.createElement('canvas'), small);
  const pen = film.getContext('2d')!;
  const sky = pen.createLinearGradient(0, 0, 0, small.height * 0.62);
  sky.addColorStop(0, light.sky[0]);
  sky.addColorStop(1, light.sky[1]);
  pen.fillStyle = sky;
  pen.fillRect(0, 0, small.width, small.height);
  if (stage) {
    const place = createPlace(shot, ad);
    try {
      stage.show(vehicle);
      stage.shoot(shot, place, small);
      pen.drawImage(stage.renderer.domElement, 0, 0);
    } finally {
      const { geometry, material } = place.children[0] as Mesh;
      geometry.dispose();
      (material as MeshLambertMaterial).dispose();
    }
  } else drawFlatPlace(pen, vehicle, shot, small);

  Object.assign(canvas, { width, height });
  const out = canvas.getContext('2d', { willReadFrequently: true })!;
  out.imageSmoothingQuality = 'medium';
  out.drawImage(film, 0, 0, width, height);
  spoil(out, shot, { width, height }, randomOf(ad + 3));
}

/** The ground, a line of trees and the simple model of the vehicle. */
function drawFlatPlace(pen: CanvasRenderingContext2D, vehicle: Vehicle, { place, around, roll, eye }: Shot, size: Size): void {
  const { width, height } = size;
  pen.save();
  pen.translate(width / 2, height / 2);
  pen.rotate((roll * Math.PI) / 180);
  pen.scale(1.12, 1.12);
  pen.translate(-width / 2, -height / 2);
  pen.fillStyle = place.id === 'garages' ? '#2a2f33' : place.id === 'flats' ? '#c9b79a' : '#6f8a58';
  for (let i = -1; i < 12; i++) {
    const high = height * (place.id === 'garages' || place.id === 'flats' ? 0.3 : 0.1 + ((i * 7) % 5) * 0.014);
    if (place.id === 'garages' || place.id === 'flats') pen.fillRect(-width * 0.1, height * 0.5 - high, width * 1.2, high);
    else { pen.beginPath(); pen.ellipse(i * width * 0.1, height * 0.5, width * 0.08, high, 0, 0, 7); pen.fill(); }
  }
  pen.fillStyle = place.ground;
  pen.fillRect(-width * 0.1, height * 0.48, width * 1.2, height);
  const sheet = document.createElement('canvas');
  const { shape } = createFlatModel(vehicle);
  paintFlat(sheet, shape, { around, above: eye * 5, zoom: 1 }, size);
  shape.dispose();
  pen.drawImage(sheet, width * 0.08, height * 0.1, width * 0.84, height * 0.84);
  if (place.id === 'garages') { pen.fillStyle = 'rgb(6 10 20 / 0.18)'; pen.fillRect(-width, -height, width * 3, height * 3); }
  pen.restore();
}

/** Everything that a bad camera and its owner do to a picture. */
export function spoil(pen: CanvasRenderingContext2D, { place, thumb }: { place: Pick<SellersPlace, 'id' | 'light'>; thumb: Shot['thumb'] }, { width, height }: Size, random: () => number): void {
  const { cast: [colour, amount] } = place.light;
  const isFlash = place.id === 'garages';
  pen.save();
  pen.globalCompositeOperation = 'soft-light';
  pen.globalAlpha = Math.min(1, amount * 3.4);
  pen.fillStyle = colour;
  pen.fillRect(0, 0, width, height);
  pen.restore();
  // Bright pictures lose their dark places, as with a dirty lens.
  pen.fillStyle = isFlash ? 'rgb(60 70 110 / 0.07)' : 'rgb(255 246 228 / 0.09)';
  pen.fillRect(0, 0, width, height);
  const edge = pen.createRadialGradient(width / 2, height / 2, height * (isFlash ? 0.3 : 0.45), width / 2, height / 2, width * (isFlash ? 0.6 : 0.72));
  edge.addColorStop(0, 'rgb(0 0 0 / 0)');
  edge.addColorStop(1, `rgb(0 0 0 / ${isFlash ? 0.72 : 0.3})`);
  pen.fillStyle = edge;
  pen.fillRect(0, 0, width, height);
  if (thumb) drawThumb(pen, thumb, { width, height }, isFlash);

  const picture = pen.getImageData(0, 0, width, height);
  const { data } = picture;
  const power = isFlash ? 26 : 15;
  // Grains of two points, as from few pixels
  const grains = Array.from({ length: 4096 }, () => (random() + random() - 1) * power);
  const start = Math.floor(random() * 4096);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const spot = (y * width + x) * 4;
      const grain = grains[(start + (x >> 1) * 7919 + (y >> 1) * 104_729) % 4096]!;
      data[spot] = data[spot]! + grain;
      data[spot + 1] = data[spot + 1]! + grain * 0.8;
      data[spot + 2] = data[spot + 2]! + grain * 1.25;
    }
  }
  pen.putImageData(picture, 0, 0);
}

/** A thumb over a corner of the lens. It is too near to be sharp. */
function drawThumb(pen: CanvasRenderingContext2D, { edge, isAbove, reach }: NonNullable<Shot['thumb']>, { width, height }: Size, isFlash: boolean): void {
  const r = height * 0.24 * reach;
  pen.save();
  pen.translate(edge === 'left' ? 0 : width, isAbove ? 0 : height);
  pen.scale(edge === 'left' ? 1 : -1, isAbove ? -1 : 1);
  pen.filter = `blur(${Math.max(1.5, height * 0.018)}px)`;
  pen.rotate(-0.62);
  const skin = pen.createRadialGradient(-r * 0.15, -r * 0.1, r * 0.1, 0, 0, r * 1.25);
  const [light, middle, dark] = isFlash ? ['#ffe9dc', '#f6b79c', '#a3553f'] : ['#eab596', '#d08f70', '#8f523c'];
  skin.addColorStop(0, light!);
  skin.addColorStop(0.6, middle!);
  skin.addColorStop(1, dark!);
  pen.fillStyle = skin;
  pen.beginPath();
  pen.ellipse(0, 0, r * 1.15, r * 0.66, 0, 0, 7);
  pen.fill();
  pen.restore();
}

/** In front of an old barn, for the text of the picture. */
export const placeText = (ad: number): string => shotOf(ad).place.text;
