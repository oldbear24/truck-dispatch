import type { Map as MapLibre } from 'maplibre-gl';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { read, write } from '../storage';
import type { LngLat } from './style';

// The land in 3D below the signs of the map. It is large, so it is only loaded when somebody wants it, and everything else knows no more than this.

/** A vehicle as the land shows it from near by. */
export interface OnLand {
  id: number;
  at: LngLat;
  /** A little ahead of it and a little behind it on its road, for the directions of the truck and of its trailer. Null for one that stands. */
  ahead: LngLat | null;
  behind: LngLat | null;
  isMine: boolean;
  vehicle: () => Vehicle;
  trailer: () => Vehicle | null;
  /** Its model is made again when this changes. */
  look: string;
}
export type Hour = 'day' | 'evening' | 'night';
export interface Land {
  /** Whether one sees the land now, and not the flat map. */
  readonly isSeen: boolean;
  drawRoads: (kind: string, lines: readonly LngLat[][]) => void;
  show: (vehicles: readonly OnLand[]) => void;
  setHour: (hour: Hour) => void;
  dispose: () => void;
}

const lands = new WeakMap<MapLibre, Land>();
export const landOf = (map: MapLibre): Land | undefined => lands.get(map);
export const setLand = (map: MapLibre, land: Land | null): void => { if (land) lands.set(map, land); else lands.delete(map); };

const key = 'map-3d';
/** Whether the land is there when one comes near. At first, only where a graphics card draws it, and never on a phone. */
export function wantsLand(): boolean {
  const chosen = read(key);
  return chosen === null ? !matchMedia('(pointer: coarse)').matches && hasCard() : chosen === 'on';
}
export const chooseLand = (isOn: boolean): void => write(key, isOn ? 'on' : 'off');

let card: boolean | undefined;
/** Without a graphics card, the browser draws 3D on the processor, and that is slow. */
export function hasCard(): boolean {
  if (card !== undefined) return card;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return card = false;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  card = !isSlow(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return card;
}
export const isSlow = (name: string): boolean => /swiftshader|basic render|warp|llvmpipe|software/i.test(name);

/** What part of the day it is, by the hour of the game. */
export const partOfDay = (hour: number): Hour => (hour < 5 || hour >= 21 ? 'night' : hour < 7 || hour >= 18.5 ? 'evening' : 'day');
