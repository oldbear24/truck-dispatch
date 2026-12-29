import { type YardSize, yardSizes } from '../plan';
import { type DecorId, type DecorItem, decorItems, type DecorSlot, decorSlots, type Owned, type YardLook } from './catalogue';

const slotNames = Object.keys(decorSlots) as DecorSlot[];
const infoOf = (slot: DecorSlot): { kind: string; isNeeded?: boolean; from: YardSize; isAtHome?: boolean } => decorSlots[slot];

/** Where a yard has a place for something. */
export const slotsIn = (size: YardSize, isHome: boolean): DecorSlot[] =>
  slotNames.filter((slot) => yardSizes.indexOf(infoOf(slot).from) <= yardSizes.indexOf(size) && (isHome || !infoOf(slot).isAtHome));

export const itemsFor = (slot: DecorSlot): DecorItem[] => decorItems.filter((item) => item.kind === decorSlots[slot].kind);
export const itemOf = (id: string): DecorItem | undefined => decorItems.find((item) => item.id === id);
/** What is in a needed place from the beginning. */
const standardFor = (slot: DecorSlot): DecorId | undefined => (infoOf(slot).isNeeded ? itemsFor(slot).find((item) => item.price === 0)!.id : undefined);

/** Everything in a yard, also what nobody has chosen. What this page does not know is left out, because a newer server can know more. */
export function lookOf(look: YardLook, size: YardSize, isHome: boolean): YardLook {
  return Object.fromEntries(slotsIn(size, isHome).flatMap((slot) => {
    const chosen = look[slot];
    const id = chosen && itemsFor(slot).some((item) => item.id === chosen) ? chosen : standardFor(slot);
    return id ? [[slot, id]] : [];
  }));
}

/** Puts something in a place, or takes it away with null. Only what differs from the beginning is kept. */
export function put(look: YardLook, slot: DecorSlot, id: DecorId | null): YardLook {
  const { [slot]: _, ...rest } = look;
  return id === null || id === standardFor(slot) ? rest : { ...rest, [slot]: id };
}

/** Everything that is wrong with a look, for the test that the server has the same rules. */
export function problemsOf(look: Readonly<Record<string, string>>, size: YardSize, isHome: boolean): string[] {
  const slots = slotsIn(size, isHome);
  return Object.entries(look).flatMap(([slot, id]) => {
    if (!slots.includes(slot as DecorSlot)) return `no such place: ${slot}`;
    return itemsFor(slot as DecorSlot).some((item) => item.id === id) ? [] : `does not fit: ${id} in ${slot}`;
  });
}

const count = (look: YardLook): Map<DecorId, number> => {
  const all = new Map<DecorId, number>();
  for (const id of Object.values(look)) all.set(id, (all.get(id) ?? 0) + 1);
  return all;
};

/** What has to be bought for a look, with its price in cents. Whatever was bought once can be put away and taken out again for free. */
export function toBuy(look: YardLook, owned: Owned): { item: DecorItem; count: number; price: number }[] {
  return [...count(look)].flatMap(([id, used]) => {
    const [item, more] = [itemOf(id)!, used - (owned[id] ?? 0)];
    return item.price > 0 && more > 0 ? { item, count: more, price: more * item.price * 100 } : [];
  });
}

export const priceOf = (look: YardLook, owned: Owned): number => toBuy(look, owned).reduce((sum, { price }) => sum + price, 0);

/** How many of a thing are bought and not in use. */
export const spare = (id: DecorId, look: YardLook, owned: Owned): number => (owned[id] ?? 0) - (count(look).get(id) ?? 0);

export const sameLook = (a: YardLook, b: YardLook): boolean => slotNames.every((slot) => (a[slot] ?? standardFor(slot)) === (b[slot] ?? standardFor(slot)));
