import type { CarePart } from '../catalogue/maintenance';
import type { Scheme } from '../models/schemes';

// How a locomotive, a plane or a boat looks. Their models are built with the kit of the trucks.

export type CarrierKind = 'train' | 'plane' | 'boat';
export interface CarrierLook {
  kind: CarrierKind;
  main: string;
  second: string;
  scheme: Scheme;
  /** What its owner calls it, and the name of the company. */
  name: string;
  company: string;
  /** Such as "193 204", "OK-NVT" or "04812345". */
  registration: string;
  /** The home port of a boat. */
  home?: string;
  /** How dirty it is, from 0 to 1. */
  dirt?: number;
  /** The colours of the loads that are on board, in their order. Only a boat shows them by itself, see `heldOn`. */
  loads?: readonly string[];
  /** In percent for each part. What is missing is new. */
  condition?: Readonly<Record<string, number>>;
}

/** The parts of each kind, and the place in the material of the trucks that shows their wear and their light. */
export const carrierParts = {
  train: { motors: 'engine', transformer: 'battery', brakes: 'brakes', wheels: 'tyres-1', collector: 'cooling', couplings: 'suspension' },
  plane: { left: 'engine', right: 'gearbox', propellers: 'cooling', tyres: 'tyres-1', flaps: 'suspension', instruments: 'battery', hull: 'body' },
  boat: { engine: 'engine', gearbox: 'gearbox', screw: 'cooling', rudder: 'suspension', pumps: 'oil', hull: 'body' },
} as const satisfies Record<CarrierKind, Record<string, CarePart>>;

/** So many containers a boat shows: three beside each other, four behind each other, in two layers. */
export const onDeck = 24;
/** Which colours they have: all of them up to that number, and with more loads every kind in its share. */
export const heldOn = (loads: readonly string[]): string[] =>
  (loads.length <= onDeck ? [...loads] : Array.from({ length: onDeck }, (_, i) => loads[Math.floor((i * loads.length) / onDeck)]!));

export const plainLook: Record<CarrierKind, CarrierLook> = {
  train: { kind: 'train', main: '#5fa23f', second: '#f3e6c3', scheme: 'band', name: 'Klára', company: 'Novák Trans', registration: '193 204' },
  plane: { kind: 'plane', main: '#f4f6f7', second: '#5fa23f', scheme: 'twotone', name: 'Vlaštovka', company: 'Novák Trans', registration: 'OK-NVT' },
  boat: { kind: 'boat', main: '#22384c', second: '#5fa23f', scheme: 'plain', name: 'Labe', company: 'Novák Trans', registration: '04812345', home: 'Dresden' },
};
