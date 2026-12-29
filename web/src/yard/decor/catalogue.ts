import type { YardSize } from '../plan';

// Everything that a player can put into a yard for its looks. The server checks a look with the same list, see scripts/catalogue.mjs.

/** What a place takes. The first six are there once in a yard, and the others are spots on the ground. */
export const placeKinds = ['wall', 'gate', 'sign', 'flags', 'lamps', 'kennel', 'large', 'small', 'tree', 'front'] as const;
export type PlaceKind = (typeof placeKinds)[number];

interface SlotInfo {
  name: string;
  kind: PlaceKind;
  /** It cannot be empty. */
  isNeeded?: boolean;
  /** The smallest yard that has it. Larger ones have it, too, so nothing gets lost when a yard grows. */
  from: YardSize;
  /** The dog lives only in the first yard. */
  isAtHome?: boolean;
}

export const decorSlots = {
  wall: { name: 'Wall', kind: 'wall', isNeeded: true, from: 'small' },
  gate: { name: 'Gate', kind: 'gate', isNeeded: true, from: 'small' },
  sign: { name: 'Company sign', kind: 'sign', from: 'small' },
  flags: { name: 'Flags', kind: 'flags', from: 'small' },
  lamps: { name: 'Lamps', kind: 'lamps', isNeeded: true, from: 'small' },
  kennel: { name: 'Kennel', kind: 'kennel', isNeeded: true, from: 'small', isAtHome: true },
  'large-1': { name: 'Beside the gate', kind: 'large', from: 'small' },
  'large-2': { name: 'Back left', kind: 'large', from: 'medium' },
  'large-3': { name: 'In the left corner', kind: 'large', from: 'medium' },
  'large-4': { name: 'Back right', kind: 'large', from: 'large' },
  'small-1': { name: 'At the lane', kind: 'small', from: 'small' },
  'small-2': { name: 'At the left wall', kind: 'small', from: 'medium' },
  'small-3': { name: 'At the back', kind: 'small', from: 'large' },
  'tree-1': { name: 'First tree', kind: 'tree', from: 'small' },
  'tree-2': { name: 'Second tree', kind: 'tree', from: 'small' },
  'tree-3': { name: 'Third tree', kind: 'tree', from: 'medium' },
  'tree-4': { name: 'Fourth tree', kind: 'tree', from: 'medium' },
  'tree-5': { name: 'Fifth tree', kind: 'tree', from: 'large' },
  'tree-6': { name: 'Sixth tree', kind: 'tree', from: 'large' },
  'front-1': { name: 'At the street, right', kind: 'front', from: 'small' },
  'front-2': { name: 'At the street, middle', kind: 'front', from: 'small' },
  'front-3': { name: 'At the street, left', kind: 'front', from: 'small' },
  'front-4': { name: 'At the street, further left', kind: 'front', from: 'medium' },
  'front-5': { name: 'At the street, by the trailers', kind: 'front', from: 'medium' },
  'front-6': { name: 'At the street, far left', kind: 'front', from: 'large' },
} as const satisfies Record<string, SlotInfo>;
export type DecorSlot = keyof typeof decorSlots;

interface Item { id: string; name: string; kind: PlaceKind; /** In whole euros. What every yard has costs nothing. */ price: number }

export const decorItems = [
  { id: 'wall-brick', name: 'Brick wall', kind: 'wall', price: 0 },
  { id: 'wall-wood', name: 'Wooden fence', kind: 'wall', price: 900 },
  { id: 'wall-steel', name: 'Steel fence', kind: 'wall', price: 1400 },
  { id: 'wall-hedge', name: 'High hedge', kind: 'wall', price: 2400 },
  { id: 'gate-plain', name: 'Simple gate', kind: 'gate', price: 0 },
  { id: 'gate-arch', name: 'Steel arch', kind: 'gate', price: 1600 },
  { id: 'gate-stone', name: 'Stone towers', kind: 'gate', price: 2600 },
  { id: 'sign-board', name: 'Painted board', kind: 'sign', price: 400 },
  { id: 'sign-light', name: 'Letters with light', kind: 'sign', price: 1800 },
  { id: 'flags-two', name: 'Two flags', kind: 'flags', price: 300 },
  { id: 'flags-four', name: 'Four flags', kind: 'flags', price: 550 },
  { id: 'lamps-plain', name: 'Street lamps', kind: 'lamps', price: 0 },
  { id: 'lamps-old', name: 'Old lanterns', kind: 'lamps', price: 1100 },
  { id: 'lamps-ball', name: 'Round lamps', kind: 'lamps', price: 800 },
  { id: 'kennel-old', name: 'Old kennel', kind: 'kennel', price: 0 },
  { id: 'kennel-villa', name: 'Dog villa', kind: 'kennel', price: 1200 },
  { id: 'coffee', name: 'Coffee corner', kind: 'large', price: 900 },
  { id: 'tennis', name: 'Table tennis', kind: 'large', price: 600 },
  { id: 'barbecue', name: 'Barbecue', kind: 'large', price: 750 },
  { id: 'fountain', name: 'Fountain', kind: 'large', price: 3500 },
  { id: 'statue', name: 'Statue of Božena', kind: 'large', price: 4000 },
  { id: 'bench', name: 'Bench', kind: 'small', price: 180 },
  { id: 'bed', name: 'Flower bed', kind: 'small', price: 220 },
  { id: 'bikes', name: 'Bicycle stand', kind: 'small', price: 260 },
  { id: 'tree-lime', name: 'Lime tree', kind: 'tree', price: 250 },
  { id: 'tree-cherry', name: 'Cherry tree', kind: 'tree', price: 400 },
  { id: 'tree-fir', name: 'Fir', kind: 'tree', price: 300 },
  { id: 'front-hedge', name: 'Low hedge', kind: 'front', price: 160 },
  { id: 'front-flowers', name: 'Flowers', kind: 'front', price: 140 },
  { id: 'front-tubs', name: 'Tubs with small trees', kind: 'front', price: 240 },
] as const satisfies readonly Item[];
export type DecorId = (typeof decorItems)[number]['id'];
export type DecorItem = (typeof decorItems)[number];

/** What stands in each place. Places that are missing are empty, or have what every yard has. */
export type YardLook = Partial<Record<DecorSlot, DecorId>>;
/** How many of each thing the company has bought for a yard, also those that are put away. */
export type Owned = Partial<Record<DecorId, number>>;
