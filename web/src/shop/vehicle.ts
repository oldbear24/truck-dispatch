import type { Dress, Look, Prices, Truck } from '../api';
import { type PartId, partOf, type Slot, slots } from '../garage/catalogue/parts';
import { fittedOn, swap } from '../garage/catalogue/rules';
import { modelOf, type Paint, type Vehicle, type VehicleId, vehicleModels } from '../garage/catalogue/vehicles';
import { bozena, flea, type VehicleLook } from '../yard/vehicle';

const paintKeys = ['main', 'second', 'rims'] as const satisfies readonly (keyof Paint)[];
const slotNames = Object.keys(slots) as Slot[];

/** A page that was open for days may not know the newest model or part. Then it shows what it knows. */
export function vehicleOf({ model, type, look, name }: Pick<Truck, 'model' | 'type' | 'look' | 'name'>): Vehicle {
  const known: VehicleId = vehicleModels.some((m) => m.id === model) ? model : type === 'van' ? 'flea' : 'bozena';
  const parts = Object.fromEntries(Object.entries(look?.parts ?? {}).filter(([slot, id]) => slot in slots && (id === null || partOf(id))));
  return { model: known, name, parts, paint: look?.paint ?? {}, sign: look?.sign || undefined };
}

/** All colours of a vehicle, also those that nobody has changed. */
export const paintOf = ({ model, paint }: Pick<Vehicle, 'model' | 'paint'>): Paint => ({ ...modelOf(model).paint, ...paint });

/** What the server stores: only what differs from the standard, always written the same way. */
export function dressOf({ model, name = '', parts, paint, sign }: Vehicle): Dress {
  const [fitted, { standard }] = [fittedOn({ model, parts }), modelOf(model)];
  const look: Look = { parts: {}, paint: {}, sign: sign?.trim() ?? '' };
  for (const slot of slotNames) if (fitted[slot] !== standard[slot]) look.parts[slot] = fitted[slot] ?? null;
  const colours = paintOf({ model, paint });
  for (const key of paintKeys) if (colours[key] !== modelOf(model).paint[key]) look.paint[key] = colours[key];
  return { name: name.trim(), look };
}

export const isSame = (a: Vehicle, b: Vehicle) => JSON.stringify(dressOf(a)) === JSON.stringify(dressOf(b));

/** One thing that the player has changed. The price is null when the server has none for it. */
export interface Changed { id: Slot | 'paint' | 'name' | 'sign'; text: string; price: number | null }

/**
 * Everything that differs from how the vehicle is now, with what the dealer wants for it. Taking something away is free, also
 * when the standard part returns. */
export function changesOf(before: Vehicle, after: Vehicle, prices: Pick<Prices, 'parts' | 'paint'>): Changed[] {
  const [old, now, { standard }] = [fittedOn(before), fittedOn(after), modelOf(after.model)];
  const found: Changed[] = [];
  for (const slot of slotNames) {
    const id = now[slot];
    if (id === old[slot]) continue;
    if (id) found.push({ id: slot, text: partOf(id)!.name, price: id === standard[slot] ? 0 : prices.parts[id] ?? null });
    else found.push({ id: slot, text: `Without ${partOf(old[slot]!)!.name.toLowerCase()}`, price: 0 });
  }
  const [was, is] = [paintOf(before), paintOf(after)];
  if (paintKeys.some((k) => was[k] !== is[k])) found.push({ id: 'paint', text: 'New colours', price: prices.paint });
  const [was2, is2] = [dressOf(before), dressOf(after)];
  if (was2.name !== is2.name) found.push({ id: 'name', text: is2.name ? `The name ${is2.name}` : 'No name', price: 0 });
  if (was2.look.sign !== is2.look.sign) found.push({ id: 'sign', text: is2.look.sign ? `“${is2.look.sign}” on the mudguards` : 'Nothing on the mudguards', price: 0 });
  return found;
}

/** Whether something goes away that was not free. It is lost then, because nobody buys used parts. */
export function losesPart(before: Vehicle, after: Vehicle): boolean {
  const [old, now, { standard }] = [fittedOn(before), fittedOn(after), modelOf(before.model)];
  return slotNames.some((slot) => old[slot] && old[slot] !== now[slot] && old[slot] !== standard[slot]);
}

/** Puts one thing back to how it was. Other parts may have to go with it, see swap. */
export function takeBack(before: Vehicle, after: Vehicle, id: Changed['id']): Vehicle {
  if (id === 'name' || id === 'sign') return { ...after, [id]: before[id] };
  if (id === 'paint') return { ...after, paint: before.paint };
  return swap(after, id, fittedOn(before)[id] ?? null)?.vehicle ?? after;
}

/** What else changes with a part, for the player to read. Null when nothing does. */
export function sideEffect(vehicle: Vehicle, slot: Slot, part: PartId | null): string | null {
  const forced = swap(vehicle, slot, part)?.changes.filter((c) => c.because) ?? [];
  if (!part || forced.length === 0) return null;
  const { name } = partOf(part)!;
  return forced.map(({ from, to }) => {
    const [old, next] = [from && partOf(from)!.name, to && partOf(to)!.name];
    return `“${name}” and “${old}” do not fit together, so ${next ? `“${next}” is there instead` : `“${old}” is gone`}.`;
  }).join(' ');
}

/** How the yard draws a vehicle. It has simpler models than the garage, but the same colours. */
export function yardLook(truck: Pick<Truck, 'model' | 'type' | 'look' | 'name'>): Partial<VehicleLook> {
  const vehicle = vehicleOf(truck);
  const { main, second, rims } = paintOf(vehicle);
  const fitted = fittedOn(vehicle);
  const base = vehicle.model === 'bozena' ? bozena : vehicle.model === 'flea' ? flea : { wear: 0.05, cab: 'large', headlights: 'square' } as const;
  return {
    // The vans of the yard always have a roof in the second colour.
    ...base, paint: main, trim: truck.type === 'van' && fitted.scheme === 'scheme-plain' ? main : second, rims,
    spoiler: fitted.roof === 'roof-fairing' || fitted.cab === 'cab-high', skirts: fitted.skirts !== undefined, extraLights: fitted.lightbar !== undefined,
  };
}

export const longestName = 24;

/** Names for a player who has no idea right now. */
const ideas = ['Rosie', 'Bruno', 'Matylda', 'Moritz', 'Olga', 'Ferda', 'Hedvika', 'Emil', 'Greta', 'Pepa', 'Lotte', 'Otto', 'Berta', 'Karlík', 'Wanda', 'Anton'];
/** The next name that no vehicle of the company has. */
export function nextName(taken: readonly string[], last?: string): string {
  const free = ideas.filter((n) => !taken.includes(n));
  const from = free.length ? free : ideas;
  return from[(from.indexOf(last ?? '') + 1) % from.length]!;
}
