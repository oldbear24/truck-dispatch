import { rulesOf } from '../../decorRules';
import { type YardSize, yardSizes } from '../plan';
import { type DecorItem, decorItems, type DecorSlot, decorSlots, type YardLook } from './catalogue';

const infoOf = (slot: DecorSlot): { from: YardSize; isAtHome?: boolean } => decorSlots[slot];

/** What one can put into a yard, and on the land of a line. */
export const yardRules = rulesOf<DecorSlot, DecorItem>(decorSlots, decorItems);
export const { itemsFor, itemOf, put, toBuy, priceOf, spare, sameLook } = yardRules;

/** Where a yard has a place for something. */
export const slotsIn = (size: YardSize, isHome: boolean): DecorSlot[] =>
  yardRules.names.filter((slot) => yardSizes.indexOf(infoOf(slot).from) <= yardSizes.indexOf(size) && (isHome || !infoOf(slot).isAtHome));

/** Everything in a yard, also what nobody has chosen. */
export const lookOf = (look: YardLook, size: YardSize, isHome: boolean): YardLook => yardRules.fill(look, slotsIn(size, isHome));
/** Everything that is wrong with a look, for the test that the server has the same rules. */
export const problemsOf = (look: Readonly<Record<string, string>>, size: YardSize, isHome: boolean): string[] => yardRules.problemsIn(look, slotsIn(size, isHome));
