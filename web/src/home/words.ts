import { carPaint, type CarModelId } from '../garage/cars/look';
import { modelOf, type VehicleId, vehicleModels } from '../garage/catalogue/vehicles';
import { duration, plural } from '../format';
import type { Help, HelpKind, HomeMemories, HomeMoney, ModelKind, Wage } from './api';
import { type HomeLook, type HomeSlot, type Memories } from './decor/catalogue';
import { homeRules, type Thing } from './rooms';

/** It never breaks between a number and its unit. */
const hours = (minutes: number) => duration(minutes * 60_000).replaceAll(' ', '\u00a0');

/** What a level of the bed, the desk or the kitchen does. All numbers come from the server. */
export function helpText(kind: HelpKind, level: number, help: Help, city: string): string {
  if (kind === 'bed') {
    const [usual, now] = [help.bed.minutes[0]!, help.bed.minutes[level] ?? help.bed.minutes[0]!];
    return now < usual ? `You are rested after ${hours(now)} in ${city}, instead of ${hours(usual)}` : `You are rested after ${hours(usual)} in ${city}`;
  }
  if (kind === 'desk') {
    const less = help.desk.minutes[level] ?? 0;
    return less > 0 ? `Loading a truck in ${city} takes ${less} min less` : `With a desk, loading in ${city} takes a little less time`;
  }
  const less = help.kitchen.percent[level] ?? 0;
  return less > 0 ? `Trips from ${city} need ${less}% less fuel, with less wear` : `With a better kitchen, trips from ${city} need a little less fuel`;
}

const helps = (kind: string): kind is HelpKind => kind === 'bed' || kind === 'desk' || kind === 'kitchen';
/** What a thing does, for the list where one chooses it. Most things are only nice. */
export const useOf = ({ kind, level }: Thing, help: Help, city: string): string | undefined => (helps(kind) && level ? helpText(kind, level, help, city) : undefined);
/** The three places that help, in the order of the list. */
export const helpSlots = ['bed', 'desk', 'kitchen'] as const satisfies readonly (HomeSlot & HelpKind)[];

/** For the models on the shelf: the colour of the own one, or that of a new one. */
export function modelPaint({ kind, model }: { kind: ModelKind; model: string }, own: ReadonlyMap<string, string>, company: string): string {
  if (kind === 'car') return carPaint[model as CarModelId]?.[0] ?? company;
  if (kind !== 'truck' && kind !== 'van') return company;
  return own.get(model) ?? (vehicleModels.some((m) => m.id === model) ? modelOf(model as VehicleId).paint.main : company);
}
/** What one sees of the memories in the room. */
export const inRoom = (memories: HomeMemories, own: ReadonlyMap<string, string>, company: string): Memories => ({
  letters: memories.letters.length, postcards: memories.postcards.length, models: memories.models.map((m) => ({ kind: m.kind, main: modelPaint(m, own, company) })),
});

/** Where memories stand in the room. Null if there is no place for them yet. */
export const placeOf = (what: 'letters' | 'postcards' | 'models', look: HomeLook): HomeSlot | null =>
  (what === 'letters' ? (look.desk ? 'desk' : 'table') : what === 'postcards' ? (look['picture-living'] === 'picture-postcards' ? 'picture-living' : null) : look.shelf ? 'shelf' : null);

export const yearOf = ({ billsAYear }: Pick<Wage, 'billsAYear'>, amount: number): number => amount * billsAYear;

/** Why a wage did not come. */
export const waitsText: Record<NonNullable<Wage['waits']>, string> = {
  money: 'The last wage was not paid, because too little would have been left in the company. Nobody owes it to you. The next one is paid if there is enough again.',
  away: 'You were away for more than 7 days, so not all wages were paid. That money is still in the company.',
};

/** What the company has to pay soon, for the sum that it keeps. What is 0 is not in the list. */
export const keptFor = ({ due, reserve }: Pick<Wage, 'due' | 'reserve'>): { name: string; amount: number }[] => [
  { name: 'Lease payments', amount: due.leases }, { name: 'Wages of your people', amount: due.people }, { name: 'Bills for your buildings', amount: due.buildings },
  { name: 'Debts', amount: due.debts }, { name: 'Trips that are planned or on the road', amount: due.trips ?? 0 }, { name: 'Fuel and small things', amount: reserve },
].filter((d) => d.amount > 0);

/** A line of the private account. */
export function moneyText({ kind, things }: Pick<HomeMoney, 'kind' | 'things'>): string {
  if (kind === 'wage') return 'Your wage';
  const names = Object.entries(things).map(([id, count]) => `${count > 1 ? `${count} × ` : ''}${homeRules.itemOf(id)?.name ?? 'Something for your flat'}`);
  return names.length ? names.join(', ') : 'Things for your flat';
}

export const memoryText = {
  letters: (n: number) => plural(n, 'letter'), postcards: (n: number) => plural(n, 'postcard'), sights: (n: number) => plural(n, 'sight'), badges: (n: number) => plural(n, 'badge'), models: (n: number) => plural(n, 'small model'),
};
