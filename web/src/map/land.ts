import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect, useReducer } from 'react';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { read, write } from '../storage';
import type { CarrierLook } from '../garage/carriers/look';
import type { WagonKind } from '../garage/carriers/wagons';
import type { Way } from '../lines/way';
import type { Seat } from '../map3d/seat';
import type { BerthKind, SpotKind } from '../map3d/footprints';
import type { Dress } from '../yard/models/yard';
import type { Outside } from '../yard/outside';
import type { YardSize } from '../yard/plan';
import type { Company } from '../yard/models/decor';
import type { CarLook } from '../garage/cars/look';
import type { LandPlaces } from '../yard/models/lineLand';
import type { LandKind } from '../yard/models/works';
import type { PlotView } from '../yard/plots';
import type { Parked } from '../yard/vehicle';
import type { Stay } from './spotOf';
import type { LngLat } from './style';

// The land in 3D below the signs of the map. It is large, so it is only loaded when somebody wants it, and everything else knows no more than this.

/** A vehicle as the land shows it from near by. */
export interface OnLand {
  id: number;
  /** Where it is, or was and will be some real milliseconds before and after now. */
  at: (later: number) => LngLat | null;
  isMine: boolean;
  vehicle: () => Vehicle;
  trailer: () => Vehicle | null;
  /** Its model is made again when this changes. */
  look: string;
  /** The place to load or the stop where it stands now. There it gets a free ramp or parking place, and drives in and out. */
  stay: Stay | null;
  /** It is the small car of the owner, and no vehicle of the company. */
  car?: () => CarLook;
}
/** The own small car. It stands at the side of a road, wherever its owner has left it. */
export interface CarOnLand { at: OnLand['at']; isDriving: boolean; /** Its model is made again when this changes. */ look: string; car: () => CarLook }
/** An own train, boat or plane on its line. */
export interface TrainOnLand {
  id: number | string;
  kind: 'train' | 'boat' | 'plane' | 'ship';
  /** The id of its line, which knows on which side the second track is. */
  line?: string;
  way: Way;
  /** The metres of its front from the first stop, now and some real milliseconds later. */
  head: (later: number) => number;
  /** It drives to the first stop. */
  isBack: boolean;
  look: CarrierLook;
  /** It belongs to somebody else: what it is, and a number for its colours. */
  other?: { model: string; look: number };
  /** A colour for each wagon, or for each container. */
  loads: readonly string[];
  /** The wagon under each of them, for a train. */
  wagons?: readonly WagonKind[];
  /** Its terminals or quays at the first and at the last stop, as in `SpotOnLand.id`. */
  berths?: readonly [first: string, last: string];
}
/** A yard at its real place. */
export interface YardOnLand {
  id: number;
  at: LngLat;
  size: YardSize;
  /** It is made again when this changes. */
  key: string;
  make: () => { plots: readonly PlotView[]; dress: Dress; parked: readonly Parked[] };
  /** The own vehicles that are at home there. */
  vehicles: readonly number[];
}
/** The own siding, hangar or berth of a company at its real place. */
export interface LandOnMap {
  id: string;
  kind: LandKind;
  size: YardSize;
  /** From its stop along the track, the river or the taxiway. */
  along: readonly LngLat[];
  /** Where the trucks go at this stop, so that it is on the same side of the river. */
  near?: LngLat;
  /** It is made again when this changes. */
  key: string;
  make: () => { places: LandPlaces; company: Company };
}
/** A place to load or a stop that gets a model of its own. */
export interface SpotOnLand { id: string; kind: SpotKind | BerthKind; at: LngLat; /** The line from here on, for a terminal or a quay. */ along?: readonly LngLat[]; /** The place to which it belongs. */ near?: LngLat }
/** The hour of the game, the season and the weather at a place. */
export interface Air { hour: number; outside: Outside; /** Of the game, for the wind. */ day?: number }
export interface Land {
  /** Whether one sees the land now, and not the flat map. */
  readonly isSeen: boolean;
  drawRoads: (kind: string, lines: readonly LngLat[][]) => void;
  show: (vehicles: readonly OnLand[]) => void;
  /** The own small car, until it gets null. */
  drive: (car: CarOnLand | null) => void;
  shine: (air: Air) => void;
  /** Rides along beside an own train, plane or boat, until it gets null. */
  sit: (seat: Seat | null) => void;
  /** Whether one sees it already. Before that, the land around it is still on its way. */
  readonly isSitting: boolean;
  /** How much of the land around the seat is there, from 0 to 1. */
  readonly ready: number;
  /** Plans the land around some places before somebody looks at it. */
  prepare: (at: readonly LngLat[]) => void;
  trains: (list: readonly TrainOnLand[]) => void;
  yards: (list: readonly YardOnLand[]) => void;
  /** The same for the own land at the lines. */
  lands: (list: readonly LandOnMap[]) => void;
  /** The middle of a yard. The game knows only a point on the road near by, and the land has found free ground beside it. */
  yardAt: (id: number) => LngLat | null;
  /** The same for own land at a line, by its `LandOnMap.id`. */
  landAt: (id: string) => LngLat | null;
  /** The same for a place to load. */
  spotAt: (id: string) => LngLat | null;
  /** Where a vehicle stands in a yard, at a ramp or on a parking place. Null for one on the road, or where nothing is free. */
  standAt: (id: number) => LngLat | null;
  /** Whether it is at home, so that the yard shows it. */
  isAtHome: (id: number) => boolean;
  /** The middle of its yard, for one that is at home. */
  homeOf: (id: number) => LngLat | null;
  dispose: () => void;
}

const waiting = new WeakMap<MapLibre, Set<() => void>>();
/** Calls back when the land has found the place of a yard or of anything else. */
function onYardsPlaced(map: MapLibre, then: () => void): () => void {
  const all = waiting.get(map) ?? new Set();
  waiting.set(map, all.add(then));
  return () => { all.delete(then); };
}
/** Draws a sign again when the land knows better where its place is. */
export function usePlaced(map: MapLibre): void {
  const [, placed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onYardsPlaced(map, placed), [map]);
}
const renewed = new WeakMap<MapLibre, Set<() => void>>();
/** The land begins again from nothing, because something in it is broken. */
export const renewLand = (map: MapLibre): void => renewed.get(map)?.forEach((then) => then());
/** A number that is another one after that. */
export function useRenewed(map: MapLibre | null): number {
  const [count, more] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!map) return;
    const all = renewed.get(map) ?? new Set();
    renewed.set(map, all.add(more));
    return () => { all.delete(more); };
  }, [map]);
  return count;
}
export const yardsPlaced = (map: MapLibre): void => waiting.get(map)?.forEach((then) => then());

const lands = new WeakMap<MapLibre, Land>();
export const landOf = (map: MapLibre): Land | undefined => lands.get(map);
/** The land of the map in the game, as long as there is one. */
let open: Land | null = null;
export const setLand = (map: MapLibre, land: Land | null): void => { if (land) lands.set(map, land); else lands.delete(map); open = land; };
/** Somebody may ride along soon. So the land there is planned already, or at least the file for the 3D map is loaded. */
export function prepareLand(at: readonly LngLat[]): void {
  if (!wantsLand()) return;
  if (open) open.prepare(at);
  else void import('../map3d/attach').catch(() => {});
}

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
