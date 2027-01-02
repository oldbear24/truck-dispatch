import { metres } from './seaWords';
import { exactMoney, money, plural, roundChange } from '../format';
import { amount as exact } from '../shop/Bill';
import type { Text } from '../happenings';
import type { CarrierModelId } from '../garage/carriers/look';
import { about, dueNow, realTime } from '../shop/words';
import type { Carrier, CarrierDebt, Line } from './api';
import { energyAmount, energyName } from './careWords';
import type { Advice, CarrierHow, HalfNow, OfferedCarrier } from './dealerApi';
import { kindOf, lowName, nameOf, stopName } from './words';

/** Each model once, with what it is on each line. The server has one entry for a model and a line. */
export function byModel(models: readonly OfferedCarrier[]): OfferedCarrier[][] {
  const all = new Map<string, OfferedCarrier[]>();
  for (const m of models) all.set(m.id, [...all.get(m.id) ?? [], m]);
  return [...all.values()];
}

/** For whom each model is good. One sentence says more than all the numbers below it. */
const goodFor: Partial<Record<CarrierModelId, string>> = {
  rail_0: 'For a small start: it is cheap, and it pays for itself first as long as you have only a few loads.',
  rail_1: 'For most days: it earns well with half of its wagons, and it is the fastest.',
  rail_2: 'For full trains: with many loads, nothing earns more. With few, it is only dear.',
  air_0: 'For small, urgent orders: one or two loads at a time.',
  air_1: 'For three or four loads at a time. It can do a little of everything.',
  air_2: 'For many orders at once: it is fast and large, and it needs a lot of fuel.',
  river_0: 'For low water and small orders: it still goes when the others have to wait.',
  river_1: 'For most days: half full, it earns well already.',
  river_2: 'For very many loads and much water. In a dry summer, it is half empty.',
  sea_0: 'Small, old and brave. It needs only three people, and the sea has to be kind.',
  sea_1: 'For one good trip in a real day. It leaves when you go to bed, and it is there when you come home.',
  sea_2: 'For very many loads. It hardly feels the waves, and no other vehicle costs so much.',
};
export const aboutCarrier = ({ id, type }: Pick<OfferedCarrier, 'id' | 'type'>): string => goodFor[id as CarrierModelId] ?? `A ${kindOf[type].low} that this page does not know yet.`;

const speedOf = ({ slowKmh, fastKmh }: Pick<OfferedCarrier, 'slowKmh' | 'fastKmh'>) => (slowKmh === fastKmh ? `${fastKmh} km/h` : `${slowKmh} to ${fastKmh} km/h`);
const tonnes = (t: number) => `${t.toLocaleString('en-GB')} t`;

/** The numbers of a model, in the same order for all kinds. */
export function numbersOf(m: OfferedCarrier): { name: string; text: string }[] {
  const { unit, amount } = m.energyPer100Km;
  return [
    { name: 'Loads', text: m.type === 'train' ? `Up to ${plural(m.maxLoads, 'wagon')}` : `Up to ${m.maxLoads}` },
    { name: m.type === 'plane' ? 'Loads and fuel together' : 'Most weight', text: tonnes(m.maxTonnes) },
    { name: 'Speed', text: speedOf(m) },
    { name: energyName(unit), text: `${energyAmount(amount, unit)} for 100 km` },
    { name: 'Upkeep', text: `${exactMoney(m.upkeepPerKm * 1000)} for 1,000 km` },
    ...(m.tank === null ? [] : [{ name: 'Tank', text: energyAmount(m.tank, unit) }]),
    ...(m.leastCm === null ? [] : [{ name: 'Water it needs', text: `${m.leastCm} cm without a load` }]),
    ...(m.mostWaves == null ? [] : [{ name: 'Waves', text: `It likes them below ${metres(m.mostWaves)}` }]),
    ...(m.iceCm == null ? [] : [{ name: 'Ice', text: `Up to ${m.iceCm} cm without the icebreaker` }]),
  ];
}

/** What is good and what is bad about a model, next to the others of its kind. Only the best in something is praised, as with trucks. */
export function carrierFacts(model: OfferedCarrier, all: readonly OfferedCarrier[]): { isGood: boolean; text: string }[] {
  const others = all.filter((m) => m.type === model.type && m.id !== model.id);
  if (!others.length) return [];
  const { low } = kindOf[model.type];
  const facts: { isGood: boolean; text: string }[] = [];
  /** `value` is better when it is larger. */
  const judge = (value: (m: OfferedCarrier) => number, best: string, worse: (less: number) => string) => {
    const less = Math.max(...others.map(value)) - value(model);
    if (less < 0) facts.push({ isGood: true, text: best });
    else if (less > 0) facts.push({ isGood: false, text: worse(less) });
  };
  const energy = energyName(model.energyPer100Km.unit).toLowerCase();
  if (others.every((m) => m.price > model.price)) facts.push({ isGood: true, text: `No other ${low} here costs less.` });
  judge((m) => m.maxLoads, `No other ${low} here takes more loads.`, (less) => `Takes ${plural(less, 'fewer load')} than the largest ${low}.`);
  judge((m) => m.fastKmh, `No other ${low} here is faster.`, (less) => `Is up to ${Math.round(less * 10) / 10} km/h slower than the fastest ${low}.`);
  judge((m) => -m.energyPer100Km.amount, `No other ${low} here needs less ${energy}.`, (less) => `Needs ${energyAmount(less, model.energyPer100Km.unit)} more for 100 km than the most economical ${low}.`);
  judge((m) => -m.upkeepPerKm, `No other ${low} here costs less upkeep.`, (less) => `Its upkeep costs ${exactMoney(less * 1000)} more for 1,000 km than the best ${low}.`);
  return facts.sort((a, b) => Number(b.isGood) - Number(a.isGood));
}

/** The same for one that the company has. Null when there is nothing to say. */
export function besideOwn(model: OfferedCarrier, own: OfferedCarrier | undefined, name: string): string | null {
  if (!own || own.id === model.id || own.type !== model.type) return null;
  const [loads, speed] = [model.maxLoads - own.maxLoads, Math.round((model.fastKmh - own.fastKmh) * 10) / 10];
  const parts = [loads !== 0 && plural(Math.abs(loads), `${loads > 0 ? 'more' : 'fewer'} load`), speed !== 0 && `up to ${Math.abs(speed)} km/h ${speed > 0 ? 'faster' : 'slower'}`].filter(Boolean);
  return parts.length ? `Next to ${name}: ${parts.join(' and ')}.` : null;
}

/** What leaves the account at once, for all three ways. */
export const dueFor = (model: Pick<OfferedCarrier, 'price' | 'lease' | 'half'>, how: CarrierHow): number => (how === 'half' ? model.half?.now ?? 0 : dueNow(model, how));

/** The third way: what it costs now, each payment and how often, and how much dearer it is in all. */
export const halfTitle = ({ now }: HalfNow): string => `Pay half now, ${money(now)}`;
export const halfText = ({ payment, everyDays, payments, fee }: HalfNow, speed: number): string =>
  `It is yours from the first day. Then come ${payments} payments of ${exact(payment)}, one every ${everyDays} game days. That is every ${about(realTime(everyDays, speed))} of real time. In all, it costs ${money(fee)} more.`;
export const halfRule = ({ everyDays, payments }: HalfNow, speed: number, low: string): string =>
  `All of it is paid after ${about(realTime(everyDays * payments, speed))}, and you can pay the rest sooner without that part of the fee. If there is not enough money for a payment, it waits without any fee, and is paid with the next one. Nobody takes the ${low} away.`;

/** Late payments: one is only a note, and from two on, it stays where it is. */
export const lateText = ({ missed, open, waits }: Pick<CarrierDebt, 'missed' | 'open' | 'waits'>): string => (waits
  ? `${plural(missed, 'payment')} are late. It finishes its trip, and then it stays where it is until you have paid. Nobody takes it away, and there is no fee.`
  : `${missed === 1 ? 'One payment' : plural(missed, 'payment')} of ${exact(open)} is late, because there was not enough money. That costs no fee, and it is paid with the next one.`);
export const shortText = (short: number): string => `The dealer would pay ${exact(short)} less for it than what is still to pay, so you cannot sell it yet. That gets better with each payment.`;

const wayOf = { lease: 'leasing it', half: 'paying half now' } as const;
/** A friendly word before somebody pays too early. It forbids nothing. */
export function adviceText({ trucks, weeks, better, betterWeeks }: Advice, low: string): string {
  const then = betterWeeks === null ? '' : ` Then you are usually ahead after ${plural(betterWeeks, 'week')}${weeks === null ? '' : `, and not after ${weeks}`}.`;
  return better === 'trucks' ? `You have ${plural(trucks, 'vehicle')}. A few more trucks first, and then this ${low}, is usually the better way.${then}` : `With ${plural(trucks, 'vehicle')}, ${wayOf[better]} is the better way.${then}`;
}

/** Before somebody buys one that is made for shorter ways. */
export const dearText = ({ loads, more }: NonNullable<OfferedCarrier['dear']>, low: string): string =>
  `On this line, a full ${low} of this kind takes only about ${plural(loads, 'load')}. Each of them costs about ${more}% more than with the best ${low} there.`;

const apartFrom = (id: number) => -1000 - id; // away from the numbers of the trucks, as in lineNews
export function newCarrierText(line: Line, id: number, name: string, stop: string, model: OfferedCarrier, how: CarrierHow): Text {
  const isLease = how === 'lease' && model.lease !== null;
  const { low } = kindOf[line.kind];
  return {
    truck: apartFrom(id), title: `${name || `Your ${low}`} is ${isLease ? 'here' : 'yours'}`, amount: roundChange(-dueFor(model, how)),
    detail: `The ${low} stands at ${stopName(line, stop)}. ${isLease ? 'You get the deposit back when you give it back. ' : how === 'half' ? 'The other half is paid bit by bit, by itself. ' : ''}Now it needs an order.`,
    links: [{ text: 'Decorate it', to: { panel: 'trucks', line: line.id, carrier: id, isLook: true } }],
  };
}
export const goneCarrierText = (line: Line, carrier: Carrier, how: 'sold' | 'returned', amount: number): Text =>
  ({ truck: apartFrom(carrier.id), title: `${nameOf(line.kind, carrier)} is ${how === 'sold' ? 'sold' : 'back at the dealer'}`, amount: roundChange(amount), detail: `${kindOf[line.kind].name} ${carrier.number} has left your company.` });

/** Why one cannot part with it now. Null if one can. */
export const keepsIt = (line: Line, carrier: Pick<Carrier, 'trip' | 'lease' | 'name' | 'number'>): string | null =>
  (carrier.trip ? `You can ${carrier.lease ? 'give it back' : 'sell it'} when ${lowName(line.kind, carrier)} stands at a ${kindOf[line.kind].stop} without a plan.` : null);
export const sellText = (value: number) => `You get ${money(value)}. That is less than it has cost, and it gets less with every kilometre.`;
