import { clock, money, plural } from '../format';
import { careParts, type CarePart } from '../garage/catalogue/maintenance';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { vehicleOf } from '../shop/vehicle';
import { type Line, type Lines } from '../lines/api';
import { modelIn } from '../garage/carriers/look';
import { type CarrierLook, carePartsOf, modelOf, plainLook } from '../garage';
import { partNames, partOf } from '../lines/careWords';
import { stopName } from '../lines/words';
import type { Address } from '../address';
import { type Ad, type AnyAd, type CarrierAd, type Findings, isCarrierAd, type Talk } from './api';

/** The name of the newspaper with the ads. */
export const newspaper = 'The Truck Stop';

/** Only what one can see from outside. */
export const vehicleIn = ({ model, type, look, plate, dirt, body }: Ad): Vehicle => ({ ...vehicleOf({ model, type, look, plate, name: '' }), dirt, condition: { body } });

export const addressOf = (ad: AnyAd): Address => ({ panel: 'trucks', isUsed: true, ad: ad.id, ...(isCarrierAd(ad) && { line: ad.line }) });

/** A carrier as one sees it from outside. */
export const carrierInAd = ({ type, model, look, sign, dirt, body }: CarrierAd): CarrierLook => ({
  ...plainLook[type], model: modelIn(type, model), main: look.main, second: look.second, scheme: look.scheme, extras: look.extras, name: '', company: '', registration: sign, dirt, condition: { hull: body },
});
const lineOf = (ad: CarrierAd, lines: Lines | null): Line | undefined => lines?.lines.find((l) => l.id === ad.line);
/** What is for sale: "Regional" or "Rail 1". */
export const modelName = (ad: AnyAd, lines: Lines | null): string => (isCarrierAd(ad) ? lineOf(ad, lines)?.models.find((m) => m.id === ad.model)?.name ?? `Used ${ad.type}` : modelOf(ad.model).name);
/** The stop where a carrier stands. Undefined for a truck, which is only in a city. */
export const standsAt = (ad: AnyAd, lines: Lines | null): string | undefined => { const line = isCarrierAd(ad) ? lineOf(ad, lines) : undefined; return line && stopName(line, (ad as CarrierAd).stop); };
export const hasGone = (ad: AnyAd): string => (ad.type === 'plane' ? 'Has flown' : ad.type === 'boat' || ad.type === 'ship' ? 'Has sailed' : 'Has driven');
/** What only a mechanic can say something about. The body is seen from outside. */
export const hiddenParts = (ad: AnyAd): string[] => (isCarrierAd(ad) ? Object.entries(partNames(ad.type)).filter(([id]) => id !== 'hull').map(([, name]) => name)
  : (({ kind, axles }) => carePartsOf(kind, axles).filter((part) => part !== 'body').map((part) => careParts[part]))(modelOf(ad.model)));
export const partName = (ad: AnyAd, part: string): string => (isCarrierAd(ad) ? partOf(ad.type, part).name : careParts[part as CarePart]);

export const yearsText = (years: number) => `${plural(years, 'year')} old`;

/** Such as "until 15:00", or "until Thu 09:00". */
export const untilText = (until: number) => `until ${clock(until)}`;

/** So few ads look like a small page, and many like a large one: how many columns there are at most. One place is for a line of the newspaper. */
export const columnsFor = (ads: number) => (ads < 3 ? Math.max(2, ads + 1) : ads < 6 ? 3 : 4);

/** What the photo shows, in words. */
export function outsideText({ body, dirt }: Pick<Ad, 'body' | 'dirt'>): string {
  const rust = body >= 75 ? 'No rust that one can see' : body >= 55 ? 'A little rust' : body >= 35 ? 'Rust and some dents' : 'A lot of rust';
  return `${rust}${dirt > 0.6 ? ', and very dirty' : dirt > 0.35 ? ', and dirty' : ''}`;
}

/** The three ways to ask for less. */
export const steps = [{ id: 'friendly', name: 'Friendly', share: 0.2 }, { id: 'fair', name: 'Fair', share: 0.5 }, { id: 'bold', name: 'Bold', share: 0.85 }] as const;
/** So much below the price would be all of the way, before the player has said a number. */
const widest = 0.22;

/** Whole amounts that somebody would say. */
const round = (cents: number) => {
  const step = cents >= 1_000_000 ? 10_000 : 5000;
  return Math.round(cents / step) * step;
};
/** What the player has offered last, or null. */
export const lastOffer = ({ lines }: Pick<Talk, 'lines'>): number | null => lines.findLast(({ offer }) => offer !== null)?.offer ?? null;
/**
 * An offer somewhere between what the seller wants and what the player has said last. It is made only from these two numbers, which both of them
 * know, so it is the same for every seller and says nothing about how low this one would go.
 */
export const offerOf = (price: number, last: number | null, share: number) => round(price - (price - (last ?? price * (1 - widest))) * share);

/** An own amount in euros as cents, or why it is not one. */
export function ownOffer(text: string, price: number, last: number | null): { cents: number } | { why: string } {
  const digits = text.replace(/[\s.,€]/g, '');
  if (!/^\d{1,9}$/.test(digits) || Number(digits) === 0) return { why: 'Write a whole amount in euros, such as 18500.' };
  const cents = Number(digits) * 100;
  if (last !== null && cents <= last) return { why: `You have offered ${money(last)} already. Say more than that.` };
  return cents >= price ? { why: `The seller wants only ${money(price)}. Offer less, or buy it.` } : { cents };
}

export const offersText = ({ state, offersLeft }: Pick<Talk, 'state' | 'offersLeft'>) =>
  (state === 'agreed' ? 'You have a deal' : state === 'over' ? 'The talk is over' : offersLeft === 0 ? 'No more offers' : plural(offersLeft, 'more offer'));

/** What is worn, the worst first, and what all of it would cost. */
export function repairsOf<P extends string>({ parts, repairs }: Findings<P>) {
  const list = repairs.map((r) => ({ ...r, percent: parts[r.part] ?? 100 })).toSorted((a, b) => a.percent - b.percent);
  return { list, price: list.reduce((sum, r) => sum + r.price, 0), minutes: list.reduce((sum, r) => sum + r.minutes, 0) };
}

/** What the seller has left out comes first, and then the worst parts. */
export const partsOf = <P extends string>({ parts, repairs }: Findings<P>, nameOf: (part: P) => string = (part) => careParts[part as CarePart]) => (Object.entries(parts) as [P, number][]).map(([part, percent]) => {
  const repair = repairs.find((r) => r.part === part);
  return { part, name: nameOf(part), percent, price: repair?.price ?? null, defect: repair?.defect ?? null };
}).toSorted((a, b) => Number(b.defect !== null) - Number(a.defect !== null) || a.percent - b.percent);
