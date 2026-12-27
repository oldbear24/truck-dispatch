// Where on a vehicle the player looks while choosing, and how the choices are sorted.
import type { Aim, Slot, VehicleId } from '../garage';
import { partsFor, slots, slotsOf } from '../garage';

export const groups = {
  paint: { name: 'Paint', slots: ['scheme'] },
  body: { name: 'Body', slots: ['cab', 'roof', 'visor', 'sides', 'skirts', 'tank', 'wheels', 'mirrors', 'bullbar', 'exhaust', 'mudguards'] },
  lights: { name: 'Lights', slots: ['lightbar', 'frontlamps', 'sidelamps', 'beacons', 'horns'] },
  extras: { name: 'Extras', slots: ['sticker-door', 'sticker-back', 'curtains', 'mascot', 'plate'] },
  names: { name: 'Names', slots: [] },
} as const satisfies Record<string, { name: string; slots: readonly Slot[] }>;
export type Group = keyof typeof groups;
export const groupNames = Object.keys(groups) as Group[];

/** The places of a group on which this model leaves a choice. */
export function placesIn(group: Group, model: VehicleId): Slot[] {
  const own = slotsOf(model);
  return groups[group].slots.filter((slot) => own.includes(slot) && partsFor(model, slot).length + (slots[slot].isNeeded ? 0 : 1) > 1);
}

/** All of the vehicle, from its best side. */
export const whole: Aim = { around: 38, above: 13, zoom: 1, at: [0.5, 0.5, 0.5] };
const front = (above: number, zoom: number, up: number, around = 28): Aim => ({ around, above, zoom, at: [0.92, up, 0.5] });
const side = (zoom: number, along: number, up: number, around = 72): Aim => ({ around, above: 10, zoom, at: [along, up, 0.8] });
const behind = (zoom: number, up: number, around = 142): Aim => ({ around, above: 12, zoom, at: [0.1, up, 0.5] });

const aims: Partial<Record<Slot, Aim>> = {
  roof: side(1.35, 0.6, 0.9, 58), visor: front(8, 1.7, 0.75), sides: behind(1.5, 0.7, 118), skirts: side(1.3, 0.4, 0.3), tank: side(1.7, 0.45, 0.25), wheels: side(1.6, 0.8, 0.2, 66),
  mirrors: front(8, 1.8, 0.65, 40), bullbar: front(10, 1.7, 0.2), exhaust: side(1.4, 0.5, 0.5, 112), mudguards: behind(1.8, 0.15, 160),
  lightbar: front(16, 1.7, 0.95), frontlamps: front(6, 1.8, 0.15), beacons: front(20, 1.7, 0.95), horns: front(24, 1.7, 0.95),
  'sticker-door': side(1.9, 0.78, 0.45, 80), 'sticker-back': behind(1.6, 0.6, 165), curtains: front(6, 1.9, 0.65, 34), mascot: front(10, 2.5, 0.6, 12), plate: front(6, 2.1, 0.55, 10),
};
/** Where to look when the player changes something there. */
export const aimAt = (slot: Slot): Aim => aims[slot] ?? whole;
/** Where the name of the mudguards is. */
export const aimAtSign = aimAt('mudguards');
