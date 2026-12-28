// What the dealer says about a model, in plain words and only from the numbers of the server.
import type { How, Offered } from '../api';
import { duration, exactMoney, plural } from '../format';
import { modelOf, type VehicleId } from '../garage/catalogue/vehicles';
import { typeName } from '../vehicles';

const day = 24 * 3_600_000;
/** In game days: four seasons of 28 days. */
export const gameYear = 112;
/** How long some days of the game are for the player, in milliseconds. */
export const realTime = (gameDays: number, speed: number) => (gameDays * day) / speed;

/** A time that can be months, for reading at a glance. */
export function about(ms: number): string {
  const days = ms / day;
  if (days < 0.125) return duration(Math.round(ms / 600_000) * 600_000);
  if (days < 2) return duration(Math.round(ms / 3_600_000) * 3_600_000);
  return days < 60 ? `${Math.round(days)} days` : `${Math.round(days / 30.4)} months`;
}

const litres = (l: number) => `${Number(l.toFixed(1))} l`;

/**
 * What is good and what is bad about a model, next to the others that can carry the same loads. Only the best in something
 * is praised, and everybody hears how far away they are from it. The prices stand beside each other in the list, so here
 * only the cheapest new one gets a word, because a used one is always cheaper.
 */
export function factsOf(model: Offered, all: readonly Offered[]): { isGood: boolean; text: string }[] {
  const others = all.filter((m) => m.type === model.type && m.id !== model.id);
  if (others.length === 0) return [];
  const type = typeName[model.type].toLowerCase();
  const facts: { isGood: boolean; text: string }[] = [];
  const judge = (value: (m: Offered) => number, best: string, worse: (more: number) => string) => {
    const more = value(model) - Math.min(...others.map(value));
    if (more < 0) facts.push({ isGood: true, text: best });
    else if (more > 0) facts.push({ isGood: false, text: worse(more) });
  };
  const alike = others.filter((m) => m.isUsed === model.isUsed);
  if (model.isUsed || alike.every((m) => m.price > model.price)) {
    const isCheapest = others.every((m) => m.price > model.price);
    if (isCheapest || !model.isUsed) facts.push({ isGood: true, text: isCheapest ? `No other ${type} here costs less.` : `No other new ${type} here costs less.` });
  }
  judge((m) => m.litresPer100Km, `No other ${type} here needs less diesel.`, (more) => `Needs ${litres(more)} more for 100 km than the most economical ${type}.`);
  judge((m) => m.upkeepPerKm, `No other ${type} here costs less upkeep.`, (more) => `Its upkeep costs ${exactMoney(more * 1000)} more for 1,000 km than the best ${type}.`);
  return facts.sort((a, b) => Number(b.isGood) - Number(a.isGood));
}

/** The same for one that the player knows from the own yard. Null when there is nothing to say. */
export function againstOwn(model: Offered, own: Offered | undefined, name: string): string | null {
  if (!own || own.id === model.id || own.type !== model.type) return null;
  const fuel = own.litresPer100Km - model.litresPer100Km;
  const upkeep = (own.upkeepPerKm - model.upkeepPerKm) * 1000;
  const parts = [
    Math.abs(fuel) >= 0.05 && `${litres(Math.abs(fuel))} ${fuel > 0 ? 'less' : 'more'} diesel for 100 km`,
    upkeep !== 0 && `${exactMoney(Math.abs(upkeep))} ${upkeep > 0 ? 'less' : 'more'} upkeep for 1,000 km`,
  ].filter(Boolean);
  return parts.length ? `Next to ${name}: ${parts.join(' and ')}.` : `Drives as cheaply as ${name}.`;
}

/** When a leased vehicle has cost as much as a bought one. */
export function leaseText({ price, lease }: Pick<Offered, 'price' | 'lease'>, speed: number, what: 'vehicle' | 'trailer' = 'vehicle'): string | null {
  if (!lease) return null;
  const count = Math.ceil(price / lease.payment);
  return `After ${plural(count, 'payment')}, in about ${about(realTime(count * lease.everyDays, speed))}, leasing has cost as much as buying, and the ${what} is still not yours. But you can give it back ${what === 'trailer' ? 'when it stands free in your home city' : 'at any time when it stands still'}.`;
}

/** What leaves the account when the player agrees. Each lease payment is for the time that comes, so the first one is due at once. */
export const dueNow = (model: Pick<Offered, 'price' | 'lease'>, how: How): number => (how === 'buy' ? model.price : model.lease ? model.lease.deposit + model.lease.payment : 0);

/** The catalogue tells about grandfather's own vehicles, but the dealer has others of the same kind. */
const usedOnes: Partial<Record<VehicleId, string>> = {
  bozena: 'The same model as grandfather\'s Božena, from somebody who took good care of it. Loud and honest, and somebody in every village can repair it.',
  flea: 'The same model as grandfather\'s Flea. It has jumped over many bumps, and wants to jump over some more.',
};
export const aboutModel = ({ id }: Pick<Offered, 'id'>) => usedOnes[id] ?? modelOf(id).description;
